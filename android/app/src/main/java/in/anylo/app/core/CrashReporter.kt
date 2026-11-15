package `in`.anylo.app.core

import android.content.Context
import android.os.Build
import `in`.anylo.app.BuildConfig
import kotlinx.serialization.encodeToString
import java.io.File
import java.util.UUID

/**
 * Self-hosted crash reports: an uncaught crash is written to a file, and sent to our own server
 * (/crash-reports) the next time the app opens. Nothing goes to a third party.
 */
object CrashReporter {
    private const val FILE = "pending-crash.json"

    fun install(context: Context, session: Session) {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            runCatching {
                val report = CrashReq(
                    appVersion = BuildConfig.VERSION_NAME,
                    osVersion = "Android ${Build.VERSION.RELEASE}",
                    device = "${Build.MANUFACTURER} ${Build.MODEL}",
                    installationId = installationId(context),
                    shopId = session.shopId,
                    message = error.message?.take(500),
                    stackTrace = error.stackTraceToString().take(20_000),
                )
                File(context.filesDir, FILE).writeText(session.json.encodeToString(report))
            }
            previous?.uncaughtException(thread, error)
        }
    }

    /** Call once at startup; quietly keeps the file if the network is down. */
    suspend fun sendPending(context: Context, session: Session) {
        val file = File(context.filesDir, FILE)
        if (!file.exists()) return
        runCatching {
            session.inbox.crash(session.json.decodeFromString<CrashReq>(file.readText()))
            file.delete()
        }.onFailure { if (it is kotlinx.serialization.SerializationException) file.delete() }
    }

    private fun installationId(context: Context): String {
        val prefs = context.getSharedPreferences("anylo.install", Context.MODE_PRIVATE)
        return prefs.getString("id", null) ?: UUID.randomUUID().toString().also { prefs.edit().putString("id", it).apply() }
    }
}
