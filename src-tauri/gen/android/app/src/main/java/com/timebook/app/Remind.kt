package com.timebook.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

/** 一条提醒计划：key 全局唯一，at 是触发时刻（毫秒），quiet 为真时走不响铃的渠道 */
data class RemindPlan(val key: String, val at: Long, val title: String, val body: String, val quiet: Boolean = false)

/**
 * 通知构建抽成公共对象。
 * 页面里的桥（App 在前台时立刻发）和闹钟接收器（App 被杀后到点发）共用同一套渠道与样式，
 * 免得两条路径的通知样式或渠道名对不上。
 */
object NotifyHelper {
  const val CHANNEL = "timebook-remind"
  /* 关掉「声音与震动」时用的静默渠道。渠道的 importance 一旦被用户或系统改过，
     代码里再改 createNotificationChannel 也不会回调，所以只能另开一个低优先级渠道 */
  const val CHANNEL_QUIET = "timebook-remind-quiet"
  const val ACTION_BTN = "com.timebook.app.REMIND_BTN"
  const val SNOOZE_MS = 10L * 60 * 1000

  fun ensureChannel(ctx: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(CHANNEL) == null) {
      val ch = NotificationChannel(CHANNEL, "提醒", NotificationManager.IMPORTANCE_HIGH)
      ch.description = "纪念日与到点提醒"
      ch.enableVibration(true)
      nm.createNotificationChannel(ch)
    }
    if (nm.getNotificationChannel(CHANNEL_QUIET) == null) {
      val q = NotificationChannel(CHANNEL_QUIET, "提醒（静默）", NotificationManager.IMPORTANCE_LOW)
      q.description = "关掉声音与震动后的提醒，只在通知栏静默出现"
      q.setSound(null, null)
      q.enableVibration(false)
      q.enableLights(false)
      nm.createNotificationChannel(q)
    }
  }

  /** key 里第二段：t:<id>:… 取 id，anniv:<id>:… 取 id，取不到返回空串 */
  private fun seg2(id: String): String {
    val a = id.indexOf(':')
    if (a < 0) return ""
    val b = id.indexOf(':', a + 1)
    return if (b < 0) id.substring(a + 1) else id.substring(a + 1, b)
  }

  /**
   * 通知的「槽位」：同一个槽位里只该有一条活着。
   * 每日收尾每天一条、每个纪念日每年一条、每条待办每次提醒一条——
   * 前面那条没被点掉或划掉，后面就叠一层，通知栏越堆越长。
   * 这台机器拿不到 activeNotifications，只能靠存下来的上一枚 tag 反查着撤。
   */
  private fun slotOf(id: String): String {
    if (id.startsWith("daily:")) return "daily"
    /* 合并提醒是「当刻这一批」的聚合，过时就该让位给下一批 */
    if (id.startsWith("g:")) return "g"
    if (id.startsWith("anniv:")) {
      val k = seg2(id)
      if (k.isNotEmpty()) return "anniv:" + k
    }
    if (id.startsWith("t:")) {
      val k = seg2(id)
      if (k.isNotEmpty()) return "t:" + k
    }
    return ""
  }

  /** 返回空串表示已发出，否则返回可直接给用户看的错误文案 */
  @Suppress("DEPRECATION")
  fun post(ctx: Context, id: String, title: String, body: String, quiet: Boolean = false): String {
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (!nm.areNotificationsEnabled()) return "系统里关闭了本应用的通知"
    ensureChannel(ctx)
    val channel = if (quiet) CHANNEL_QUIET else CHANNEL
    val intent = Intent(ctx, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
      putExtra("remindKey", id)
    }
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or
      (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
    val pi = PendingIntent.getActivity(ctx, id.hashCode(), intent, flags)
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(ctx, channel)
    } else {
      Notification.Builder(ctx)
    }
    val n = builder
      .setContentTitle(if (title.isBlank()) "时光簿" else title)
      .setContentText(body)
      .setStyle(Notification.BigTextStyle().bigText(body))
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentIntent(pi)
      .setAutoCancel(true)
      .setShowWhen(true)
      .apply {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
          setPriority(if (quiet) Notification.PRIORITY_LOW else Notification.PRIORITY_HIGH)
          if (quiet) setDefaults(0)
        }
        /* 单条提醒给两个按钮。合并提醒一次涉及好几条，没有明确的「完成」语义，就不放 */
        if (id.startsWith("t:")) {
          addAction(0, "完成", actionPi(ctx, id, "done"))
          addAction(0, "推迟 10 分钟", actionPi(ctx, id, "snooze"))
        }
      }
      .build()
    // 同一个 key 覆盖旧通知，提醒不会越堆越多
    val tag = if (id.isBlank()) "timebook" else id
    val slot = slotOf(id)
    /* 同槽位的旧通知先撤：昨天的收尾提醒不该还压着今天的 */
    if (slot.isNotEmpty()) {
      val prev = RemindStore.postedTag(ctx, slot)
      if (prev.isNotEmpty() && prev != tag) {
        try {
          nm.cancel(prev, prev.hashCode())
        } catch (e: Exception) {
          // 撤不掉就算了，新的照样发，不能因为一条旧通知挡住提醒
        }
      }
    }
    nm.notify(tag, id.hashCode(), n)
    if (slot.isNotEmpty()) RemindStore.setPostedTag(ctx, slot, tag)
    return ""
  }

  /**
   * 撤掉与某条待办相关的已发通知，返回撤掉条数。
   * 单条提醒的 tag 是 t:<id>:<日期>:<时刻>；同一分钟多条合并后的 tag 里用 ~<id>~ 把各条 id 包住。
   * 两种形态都按 id 命中，待办被完成或删掉以后通知栏不会还挂着一条已经做完的事。
   */
  fun cancelForTask(ctx: Context, taskId: String): Int {
    if (taskId.isBlank()) return 0
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return 0
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    var n = 0
    try {
      for (sb in nm.activeNotifications) {
        val tag = sb.tag ?: ""
        if (tag.contains(":" + taskId + ":") || tag.contains("~" + taskId + "~")) {
          nm.cancel(tag, sb.id)
          n++
        }
      }
    } catch (e: Exception) {
      // 拿不到活动通知就当作没发过，不能让异常打断删除流程
    }
    return n
  }

  /** 通知按钮用的广播：带上提醒 key 和要做的动作，由 ActionReceiver 记账 */
  private fun actionPi(ctx: Context, key: String, act: String): PendingIntent {
    val i = Intent(ctx, ActionReceiver::class.java).apply {
      action = ACTION_BTN
      putExtra("key", key)
      putExtra("act", act)
    }
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or
      (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
    return PendingIntent.getBroadcast(ctx, (key + "#" + act).hashCode(), i, flags)
  }
}

/** 提醒计划与「已发」标记落在 SharedPreferences，App 被杀也还在 */
object RemindStore {
  private const val PREF = "timebook-remind-v1"

  private fun sp(c: Context) = c.getSharedPreferences(PREF, Context.MODE_PRIVATE)

  fun savePlans(c: Context, json: String) {
    sp(c).edit().putString("plans", json).apply()
  }

  fun plans(c: Context): List<RemindPlan> {
    val raw = sp(c).getString("plans", "[]") ?: "[]"
    val out = ArrayList<RemindPlan>()
    try {
      val arr = JSONArray(raw)
      for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        val key = o.optString("key")
        val at = o.optLong("at")
        if (key.isEmpty() || at <= 0L) continue
        out.add(RemindPlan(key, at, o.optString("title"), o.optString("body"), o.optBoolean("q")))
      }
    } catch (e: Exception) {
      // 计划坏了就当没有，不能让解析异常把闹钟流程打断
    }
    return out
  }

  /** 上一轮排出去的 key，改计划时要按它逐个撤闹钟 */
  fun saveScheduled(c: Context, keys: List<String>) {
    sp(c).edit().putStringSet("scheduled", HashSet(keys)).apply()
  }

  fun scheduled(c: Context): List<String> {
    val s = sp(c).getStringSet("scheduled", emptySet()) ?: emptySet()
    return ArrayList(s)
  }

  fun isFired(c: Context, key: String): Boolean {
    val s = sp(c).getStringSet("fired", emptySet()) ?: emptySet()
    return s.contains(key)
  }

  fun markFired(c: Context, key: String) {
    val cur = HashSet(sp(c).getStringSet("fired", emptySet()) ?: emptySet())
    // 攒太多就换一批，避免这个集合无限长
    if (cur.size > 400) cur.clear()
    cur.add(key)
    sp(c).edit().putStringSet("fired", cur).apply()
  }

  fun firedCount(c: Context): Int {
    return (sp(c).getStringSet("fired", emptySet()) ?: emptySet()).size
  }

  /* ---------- 通知槽位：记下每个槽位最后发出去的那枚 tag ---------- */
  /* 系统不给读活动通知列表，只能自己记着上一条，发新的之前把它撤掉 */
  fun postedTag(c: Context, slot: String): String {
    return sp(c).getString("slot:" + slot, "") ?: ""
  }

  fun setPostedTag(c: Context, slot: String, tag: String) {
    sp(c).edit().putString("slot:" + slot, tag).apply()
  }

  /* ---------- 通知按钮记下的动作 ---------- */
  /* 按钮点在广播接收器里，那会儿页面很可能根本没起来，改不了前端数据。
     所以先记账，等前端跑起来再一次性落库 */
  fun pushOp(c: Context, key: String, act: String) {
    val arr = try {
      JSONArray(sp(c).getString("ops", "[]") ?: "[]")
    } catch (e: Exception) {
      JSONArray()
    }
    val o = JSONObject()
    o.put("key", key)
    o.put("act", act)
    o.put("at", System.currentTimeMillis())
    arr.put(o)
    val keep = JSONArray()
    val from = Math.max(0, arr.length() - 20)
    for (i in from until arr.length()) keep.put(arr.get(i))
    sp(c).edit().putString("ops", keep.toString()).apply()
  }

  /** 取走并清空，前端只处理一次 */
  fun takeOps(c: Context): String {
    val cur = sp(c).getString("ops", "[]") ?: "[]"
    if (cur != "[]") sp(c).edit().putString("ops", "[]").apply()
    return cur
  }

  /* ---------- 推迟十分钟的临时计划 ---------- */
  /* 单独存一份，不跟前端推来的计划混在一起，下次整表覆盖也动不到它 */
  fun saveSnooze(c: Context, p: RemindPlan) {
    val arr = try {
      JSONArray(sp(c).getString("snooze", "[]") ?: "[]")
    } catch (e: Exception) {
      JSONArray()
    }
    val out = JSONArray()
    for (i in 0 until arr.length()) {
      val o = arr.optJSONObject(i) ?: continue
      if (o.optString("key") == p.key) continue
      out.put(o)
    }
    val o = JSONObject()
    o.put("key", p.key)
    o.put("at", p.at)
    o.put("title", p.title)
    o.put("body", p.body)
    out.put(o)
    sp(c).edit().putString("snooze", out.toString()).apply()
  }

  fun snoozePlans(c: Context): List<RemindPlan> {
    val raw = sp(c).getString("snooze", "[]") ?: "[]"
    val out = ArrayList<RemindPlan>()
    try {
      val arr = JSONArray(raw)
      for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        val key = o.optString("key")
        val at = o.optLong("at")
        if (key.isEmpty() || at <= 0L) continue
        out.add(RemindPlan(key, at, o.optString("title"), o.optString("body"), o.optBoolean("q")))
      }
    } catch (e: Exception) {
      // 解析不了就当没有，不能让推迟记录把提醒流程卡住
    }
    return out
  }

  fun removeSnooze(c: Context, key: String) {
    val arr = try {
      JSONArray(sp(c).getString("snooze", "[]") ?: "[]")
    } catch (e: Exception) {
      return
    }
    val out = JSONArray()
    for (i in 0 until arr.length()) {
      val o = arr.optJSONObject(i) ?: continue
      if (o.optString("key") == key) continue
      out.put(o)
    }
    sp(c).edit().putString("snooze", out.toString()).apply()
  }
}

/**
 * 用 AlarmManager 把未来提醒排进系统。
 * 计划由前端推过来（受系统 40 条上限与 8 天窗口约束），这里只负责撤旧、排新。
 */
object RemindScheduler {
  private const val MAX_PLANS = 40
  private const val HORIZON_MS = 8L * 24 * 60 * 60 * 1000

  fun sync(c: Context, json: String) {
    RemindStore.savePlans(c, json)
    rescheduleAll(c)
  }

  fun rescheduleAll(c: Context) {
    val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    // 先撤掉上一轮排出去的，避免计划改过之后旧闹钟还在响
    RemindStore.scheduled(c).forEach {
      try {
        am.cancel(pending(c, it))
      } catch (e: Exception) {
      }
    }
    val now = System.currentTimeMillis()
    val horizon = now + HORIZON_MS
    val upcoming = RemindStore.plans(c)
      .filter { it.at > now && it.at < horizon && !RemindStore.isFired(c, it.key) }
      .sortedBy { it.at }
      .take(MAX_PLANS)
    val keys = ArrayList<String>()
    upcoming.forEach { p ->
      try {
        val pi = pending(c, p.key)
        if (exactAllowed(am)) {
          am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, p.at, pi)
        } else {
          // 系统没给「精确闹钟」权限时退回宽松模式，可能晚几分钟，但不会不响
          am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, p.at, pi)
        }
        keys.add(p.key)
      } catch (e: Exception) {
      }
    }
    RemindStore.saveScheduled(c, keys)
  }

  fun cancelAll(c: Context) {
    val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    RemindStore.scheduled(c).forEach {
      try {
        am.cancel(pending(c, it))
      } catch (e: Exception) {
      }
    }
    RemindStore.saveScheduled(c, ArrayList())
  }

  /** 推迟：沿用原提醒的标题正文，十分钟后当一条独立提醒再响一次 */
  fun snooze(c: Context, key: String, delayMs: Long = NotifyHelper.SNOOZE_MS) {
    val plan = RemindStore.plans(c).firstOrNull { it.key == key }
      ?: RemindStore.snoozePlans(c).firstOrNull { it.key == key }
    val title = plan?.title ?: "提醒"
    val body = plan?.body ?: ""
    val at = System.currentTimeMillis() + delayMs
    /* 后缀 :sn 让接收器认得出这是推迟出来的那条，响完要把它从暂存放里删掉 */
    val skey = key + ":sn"
    RemindStore.saveSnooze(c, RemindPlan(skey, at, title, body, plan?.quiet ?: false))
    val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    try {
      if (exactAllowed(am)) {
        am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(c, skey))
      } else {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(c, skey))
      }
    } catch (e: Exception) {
      // 排不上就当没推迟，通知已经撤了，用户还会看到原来的待办
    }
  }

  private fun exactAllowed(am: AlarmManager): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) am.canScheduleExactAlarms() else true
  }

  private fun pending(c: Context, key: String): PendingIntent {
    val i = Intent(c, RemindReceiver::class.java).apply {
      action = "com.timebook.app.REMIND"
      putExtra("key", key)
    }
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or
      (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
    return PendingIntent.getBroadcast(c, key.hashCode(), i, flags)
  }
}

/** 到点被系统叫醒：读计划、发通知、记已经发过 */
class RemindReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val key = intent.getStringExtra("key") ?: return
    val app = context.applicationContext
    if (RemindStore.isFired(app, key)) return
    /* 正式计划里找不到，再看推迟那一份：推迟出来的提醒不在前端推来的计划里 */
    val plan = RemindStore.plans(app).firstOrNull { it.key == key }
      ?: RemindStore.snoozePlans(app).firstOrNull { it.key == key }
      ?: return
    val r = try {
      NotifyHelper.post(app, key, plan.title, plan.body, plan.quiet)
    } catch (e: Exception) {
      "通知失败：" + (e.message ?: e.javaClass.simpleName)
    }
    if (r.isEmpty()) {
      RemindStore.markFired(app, key)
      if (key.endsWith(":sn")) RemindStore.removeSnooze(app, key)
    }
  }
}

/** 通知上的「完成」「推迟 10 分钟」被点：先撤掉这条通知，再把动作记下来 */
class ActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val app = context.applicationContext
    val key = intent.getStringExtra("key") ?: return
    val act = intent.getStringExtra("act") ?: return
    try {
      val nm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      nm.cancel(key, key.hashCode())
    } catch (e: Exception) {
    }
    RemindStore.pushOp(app, key, act)
    if (act == "snooze") {
      try {
        RemindScheduler.snooze(app, key)
      } catch (e: Exception) {
      }
    }
  }
}

/** 开机或应用被覆盖安装后，系统里的闹钟会被清空，这里按存的计划重排一遍 */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val a = intent.action ?: return
    if (a == Intent.ACTION_BOOT_COMPLETED ||
      a == "android.intent.action.QUICKBOOT_POWERON" ||
      a == Intent.ACTION_MY_PACKAGE_REPLACED
    ) {
      try {
        RemindScheduler.rescheduleAll(context.applicationContext)
      } catch (e: Exception) {
      }
    }
  }
}