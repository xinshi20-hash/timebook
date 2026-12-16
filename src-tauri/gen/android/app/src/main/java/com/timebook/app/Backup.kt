package com.timebook.app

import android.content.Context
import android.webkit.JavascriptInterface
import java.io.File
import java.lang.ref.WeakReference
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 本地备份的落盘与读取。
 *
 * 放在 getExternalFilesDir（Android/data/com.timebook.app/files/backup）：
 * 这个目录归本应用独占，写它不需要任何存储权限，也不会弹授权框；
 * 卸载应用时跟着一起清掉，不会在用户手机里留一堆孤儿文件。
 * 连电脑（MTP）或文件管理器里能直接看到并拷走，作为「换机带数据」的出口。
 */
object BackupStore {
  private const val DIR = "backup"
  private const val MAX_KEEP = 20

  private fun dir(c: Context): File {
    val base = c.getExternalFilesDir(null) ?: c.filesDir
    val d = File(base, DIR)
    if (!d.exists()) d.mkdirs()
    return d
  }

  private fun stamp(): String {
    return SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
  }

  /** 写一份备份，返回绝对路径；内容为空时返回以 ! 开头的说明 */
  fun save(c: Context, json: String): String {
    if (json.isNullOrBlank()) return "!没有可备份的数据"
    val f = File(dir(c), "timebook-" + stamp() + ".json")
    f.writeText(json, Charsets.UTF_8)
    if (!f.exists() || f.length() <= 0L) return "!写入失败"
    return f.absolutePath
  }

  /** 列出备份：每行「文件名|字节数|最后修改毫秒」，按时间从新到旧 */
  fun list(c: Context): String {
    val files = dir(c).listFiles { f -> f.isFile && f.name.endsWith(".json") } ?: return ""
    return files.sortedByDescending { it.lastModified() }
      .joinToString("\n") { it.name + "|" + it.length() + "|" + it.lastModified() }
  }

  /** 读回指定备份；文件名非法或不存在时返回空串 */
  fun read(c: Context, name: String): String {
    if (name.isBlank() || name.contains("/") || name.contains("\\") || name.contains("..")) return ""
    val f = File(dir(c), name)
    if (!f.exists() || !f.isFile) return ""
    return f.readText(Charsets.UTF_8)
  }

  /** 只留最近 keep 份，返回删掉的份数 */
  fun prune(c: Context, keep: Int): Int {
    val k = if (keep < 1) 1 else if (keep > MAX_KEEP) MAX_KEEP else keep
    val files = dir(c).listFiles { f -> f.isFile && f.name.endsWith(".json") } ?: return 0
    var n = 0
    files.sortedByDescending { it.lastModified() }.drop(k).forEach { if (it.delete()) n++ }
    return n
  }

  /** 备份目录的绝对路径，给设置页显示用 */
  fun path(c: Context): String = dir(c).absolutePath
}

/** 前端 JS 桥：备份的写、列、读、清理由页面驱动，原生只负责落盘 */
class BackupBridge(activity: MainActivity) {
  private val ref = WeakReference(activity)

  @JavascriptInterface
  fun save(json: String): String {
    val a = ref.get() ?: return "!页面已关闭"
    return try {
      BackupStore.save(a.applicationContext, json)
    } catch (e: Exception) {
      "!" + (e.message ?: e.javaClass.simpleName)
    }
  }

  @JavascriptInterface
  fun list(): String {
    val a = ref.get() ?: return ""
    return try {
      BackupStore.list(a.applicationContext)
    } catch (e: Exception) {
      ""
    }
  }

  @JavascriptInterface
  fun read(name: String): String {
    val a = ref.get() ?: return ""
    return try {
      BackupStore.read(a.applicationContext, name)
    } catch (e: Exception) {
      ""
    }
  }

  @JavascriptInterface
  fun prune(keep: Int): Int {
    val a = ref.get() ?: return 0
    return try {
      BackupStore.prune(a.applicationContext, keep)
    } catch (e: Exception) {
      0
    }
  }

  @JavascriptInterface
  fun path(): String {
    val a = ref.get() ?: return ""
    return try {
      BackupStore.path(a.applicationContext)
    } catch (e: Exception) {
      ""
    }
  }
}