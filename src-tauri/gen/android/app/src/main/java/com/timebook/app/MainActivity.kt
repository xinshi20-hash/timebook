package com.timebook.app

import android.app.NotificationManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.core.view.WindowInsetsControllerCompat
import java.io.File
import java.lang.ref.WeakReference

class MainActivity : TauriActivity() {

  private val lightPaper = Color.parseColor("#F8F5EF")
  private val darkBar = Color.parseColor("#000000")
  private val darkNav = Color.parseColor("#121212")

  /** 点通知进来时带过来的提醒 key，等页面起来后前端取一次就清掉 */
  @Volatile
  private var pendingRemindKey: String? = null

  /** 取走待处理的提醒 key；取过就清空，避免同一个 key 反复触发定位 */
  internal fun takePendingRemindKey(): String {
    val k = pendingRemindKey ?: return ""
    pendingRemindKey = null
    return k
  }

  private fun takeRemindKey(data: Intent?) {
    val k = data?.getStringExtra("remindKey") ?: return
    if (k.isNotBlank()) pendingRemindKey = k
  }

  /** 前端 JS 桥：按应用内明暗主题与纸色设置系统状态栏与导航栏配色 */
  private class BarBridge(activity: MainActivity) {
    private val ref = WeakReference(activity)

    @JavascriptInterface
    fun setDark(dark: Boolean) {
      val a = ref.get() ?: return
      a.runOnUiThread { a.applyBarTheme(dark) }
    }

    @JavascriptInterface
    fun setBarColors(status: String, nav: String, dark: Boolean) {
      val a = ref.get() ?: return
      a.runOnUiThread { a.applyBarColorsHex(status, nav, dark) }
    }
  }

  /** 前端 JS 桥：把 canvas 导出的 PNG 写进系统相册（Pictures/时光簿） */
  private class ImageBridge(activity: MainActivity) {
    private val ref = WeakReference(activity)

    /** 返回空串表示成功，否则返回可直接展示给用户的错误文案 */
    @JavascriptInterface
    fun saveImage(dataUrl: String, name: String): String {
      val a = ref.get() ?: return "页面已关闭"
      return try {
        val raw = dataUrl.substringAfter("base64,", dataUrl)
        val bytes = Base64.decode(raw, Base64.DEFAULT)
        val fileName = if (name.isBlank()) "timebook-" + System.currentTimeMillis() + ".png" else name
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
            put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/时光簿")
            put(MediaStore.Images.Media.IS_PENDING, 1)
          }
          val resolver = a.contentResolver
          val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
            ?: return "相册拒绝写入"
          resolver.openOutputStream(uri)?.use { it.write(bytes) } ?: return "无法写入图片数据"
          values.clear()
          values.put(MediaStore.Images.Media.IS_PENDING, 0)
          resolver.update(uri, values, null, null)
          ""
        } else {
          // Android 9 及以下往公共图片目录写文件需要存储权限
          val ok = a.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
            PackageManager.PERMISSION_GRANTED
          if (!ok) return "当前系统版本需要存储权限，请在系统设置里允许后重试"
          val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "时光簿")
          if (!dir.exists() && !dir.mkdirs()) return "无法创建相册目录"
          val f = File(dir, fileName)
          f.writeBytes(bytes)
          android.media.MediaScannerConnection.scanFile(a, arrayOf(f.absolutePath), arrayOf("image/png"), null)
          ""
        }
      } catch (e: Exception) {
        "保存失败：" + (e.message ?: e.javaClass.simpleName)
      }
    }
  }

  /** 前端 JS 桥：把提醒发成系统通知，通知栏与锁屏都能看到 */
  private class NotifBridge(activity: MainActivity) {
    private val ref = WeakReference(activity)

    /** 返回空串表示已发出，否则返回可直接展示给用户的错误文案 */
    @JavascriptInterface
    fun notify(id: String, title: String, body: String): String {
      val a = ref.get() ?: return "页面已关闭"
      return try {
        a.postNotification(id, title, body)
      } catch (e: Exception) {
        "通知失败：" + (e.message ?: e.javaClass.simpleName)
      }
    }

    @JavascriptInterface
    fun enabled(): Boolean {
      val a = ref.get() ?: return false
      val nm = a.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      return nm.areNotificationsEnabled()
    }

    /** 安装包自己的 versionName，设置页「关于」直接显示它，避免写死的版本号过期 */
    @JavascriptInterface
    fun version(): String {
      val a = ref.get() ?: return ""
      return try {
        val pi = a.packageManager.getPackageInfo(a.packageName, 0)
        pi.versionName ?: ""
      } catch (e: Exception) {
        ""
      }
    }
  }

  /** 前端 JS 桥：把未来提醒计划交给系统闹钟，App 被杀也能到点响 */
  private class AlarmBridge(activity: MainActivity) {
    private val ref = WeakReference(activity)

    /** 返回空串表示排好了，否则返回可直接展示给用户的错误文案 */
    @JavascriptInterface
    fun sync(json: String): String {
      val a = ref.get() ?: return "页面已关闭"
      return try {
        RemindScheduler.sync(a.applicationContext, json)
        ""
      } catch (e: Exception) {
        "排闹钟失败：" + (e.message ?: e.javaClass.simpleName)
      }
    }

    /** 系统里当前排了多少条，调试用 */
    @JavascriptInterface
    fun scheduled(): Int {
      val a = ref.get() ?: return 0
      return RemindStore.scheduled(a.applicationContext).size
    }

    @JavascriptInterface
    fun firedCount(): Int {
      val a = ref.get() ?: return 0
      return RemindStore.firedCount(a.applicationContext)
    }

    @JavascriptInterface
    fun cancelAll(): String {
      val a = ref.get() ?: return "页面已关闭"
      return try {
        RemindScheduler.cancelAll(a.applicationContext)
        ""
      } catch (e: Exception) {
        "撤闹钟失败：" + (e.message ?: e.javaClass.simpleName)
      }
    }

    /** 这次是不是从通知点进来的：返回提醒 key，空串表示不是 */
    @JavascriptInterface
    fun lastKey(): String {
      val a = ref.get() ?: return ""
      return try {
        a.takePendingRemindKey()
      } catch (e: Exception) {
        ""
      }
    }

    /** 按提醒 key 精确撤掉那条通知。
     key 就是当初发通知时用的 tag，通知 id 是它的 hashCode。
     实测按活动通知列表反查在这台机器上拿不到东西，所以走这条直接撤 */
    @JavascriptInterface
    fun cancelKey(key: String): Boolean {
      if (key.isBlank()) return false
      val a = ref.get() ?: return false
      return try {
        val nm = a.applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(key, key.hashCode())
        true
      } catch (e: Exception) {
        false
      }
    }

    /** 待办被完成或删除后，把已经发出去的那条通知一起撤掉，返回撤掉条数 */
    @JavascriptInterface
    fun cancelTask(id: String): Int {
      val a = ref.get() ?: return 0
      return try {
        NotifyHelper.cancelForTask(a.applicationContext, id)
      } catch (e: Exception) {
        0
      }
    }

    /** 通知按钮记下的动作，前端起来取一次，取过就清空 */
    @JavascriptInterface
    fun takeOps(): String {
      val a = ref.get() ?: return "[]"
      return try {
        RemindStore.takeOps(a.applicationContext)
      } catch (e: Exception) {
        "[]"
      }
    }

    /**
     * 提醒链路自检：设置页那条状态条直接显示这几项。
     * notif 通知总开关、imp 渠道响铃级别、quiet 静默渠道是否存在、
     * bg 电池优化豁免、exact 精确闹钟权限、sched 当前排了几条
     */
    @JavascriptInterface
    fun status(): String {
      val a = ref.get() ?: return "{}"
      return try {
        val ctx = a.applicationContext
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val ch = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          nm.getNotificationChannel(NotifyHelper.CHANNEL)
        } else {
          null
        }
        val quietCh = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          nm.getNotificationChannel(NotifyHelper.CHANNEL_QUIET)
        } else {
          null
        }
        val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as android.app.AlarmManager
        val o = org.json.JSONObject()
        o.put("notif", nm.areNotificationsEnabled())
        o.put("imp", ch?.importance ?: -1)
        o.put("quiet", quietCh != null)
        o.put("bg", pm.isIgnoringBatteryOptimizations(ctx.packageName))
        o.put(
          "exact",
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) am.canScheduleExactAlarms() else true
        )
        o.put("sched", RemindStore.scheduled(ctx).size)
        o.toString()
      } catch (e: Exception) {
        "{}"
      }
    }

    /** kind = notif 打开本应用的通知设置页；kind = battery 打开电池优化豁免申请 */
    @JavascriptInterface
    fun openSystem(kind: String): Boolean {
      val a = ref.get() ?: return false
      return try {
        val i = if (kind == "battery") {
          Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
            .setData(Uri.parse("package:" + a.packageName))
        } else {
          Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, a.packageName)
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        a.startActivity(i)
        true
      } catch (e: Exception) {
        false
      }
    }
  }

  /** 通知的构建与渠道统一放在 NotifyHelper 里，闹钟接收器要用同一套 */
  fun postNotification(id: String, title: String, body: String): String {
    return NotifyHelper.post(this, id, title, body)
  }

  private fun parseHex(hex: String?): Int? {
    if (hex.isNullOrBlank()) return null
    return try { Color.parseColor(hex) } catch (e: IllegalArgumentException) { null }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // 冷启动时通知带的 key 在启动 Intent 里
    takeRemindKey(intent)
    // 键盘以「挤压」而不是「覆盖」的方式出现，WebView 会随之上缩，
    // 表单弹窗才能整张落在键盘上方（悬浮覆盖时下半截永远被压住）。
    window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
  }

  /* 通知带 SINGLE_TOP|CLEAR_TOP，App 已经开着时点通知走这里，不走 onCreate */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    takeRemindKey(intent)
  }

  override fun onWebViewCreate(webView: WebView) {
    // 版面字号按 CSS 设计值固定，不跟随系统字体缩放。
    // 系统 fontScale 常被调成 0.85 之类，会让整站文字缩水、留白显得更大。
    webView.settings.textZoom = 100
    // 局域网同步走明文 http。兼容模式允许页面向局域网明文地址发请求，
    // 避免 WebView 默认的混合内容策略（MIXED_CONTENT_NEVER_ALLOW）把探测/同步请求拦掉。
    webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
    webView.addJavascriptInterface(BarBridge(this), "AndroidBar")
    webView.addJavascriptInterface(ImageBridge(this), "AndroidImage")
    webView.addJavascriptInterface(NotifBridge(this), "AndroidNotify")
    webView.addJavascriptInterface(AlarmBridge(this), "AndroidAlarm")
    webView.addJavascriptInterface(BackupBridge(this), "AndroidBackup")
    // 页面脚本启动前先读一次本地存档，尽量让首屏配色正确；
    // 前端 applyTheme 启动后还会再回调一次纠正。
    webView.evaluateJavascript(
      "(function(){try{var raw=localStorage.getItem('timebook.data.v1');var dark=false;" +
        "if(raw){var d=JSON.parse(raw);dark=!!(d.settings&&d.settings.theme==='dark');}" +
        "if(window.AndroidBar){AndroidBar.setDark(dark);}}catch(e){}})();",
      null
    )
  }

  fun applyBarTheme(dark: Boolean) {
    applyBarColors(if (dark) darkBar else lightPaper, if (dark) darkNav else lightPaper, dark)
  }

  fun applyBarColorsHex(status: String, nav: String, dark: Boolean) {
    val statusColor = parseHex(status) ?: if (dark) darkBar else lightPaper
    val navColor = parseHex(nav) ?: if (dark) darkNav else lightPaper
    applyBarColors(statusColor, navColor, dark)
  }

  fun applyBarColors(status: Int, nav: Int, dark: Boolean) {
    window.statusBarColor = status
    window.navigationBarColor = nav
    // 浅色底用深色图标，深色底用浅色图标
    val controller = WindowInsetsControllerCompat(window, window.decorView)
    controller.isAppearanceLightStatusBars = !dark
    controller.isAppearanceLightNavigationBars = !dark
  }
}
