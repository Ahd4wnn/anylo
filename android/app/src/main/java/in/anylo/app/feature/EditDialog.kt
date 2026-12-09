package `in`.anylo.app.feature

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import `in`.anylo.app.AppState
import `in`.anylo.app.ui.AnyloField
import `in`.anylo.app.ui.Anylo
import `in`.anylo.app.ui.ErrorBanner
import kotlinx.coroutines.launch

data class EditField(val key: String, val label: String, val initial: String?, val keyboard: KeyboardType = KeyboardType.Text)

/**
 * One dialog for every "edit" in the app (owner/manager): fields in, Save out, and an optional delete that
 * asks twice. [onSave] gets the typed values by key; it throws to show the server's message.
 */
@Composable
fun EditDialog(
    app: AppState,
    title: String,
    fields: List<EditField>,
    onClose: () -> Unit,
    deleteLabel: String? = null,
    onDelete: (suspend () -> Unit)? = null,
    extra: @Composable () -> Unit = {},
    onSave: suspend (Map<String, String>) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val values = remember { mutableStateMapOf<String, String>().apply { fields.forEach { put(it.key, it.initial.orEmpty()) } } }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    fun run(block: suspend () -> Unit) = scope.launch {
        busy = true; error = null
        runCatching { block() }.onSuccess { onClose() }.onFailure { error = app.session.messageOf(it) }
        busy = false
    }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(if (confirmDelete) "Sure?" else title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                ErrorBanner(error)
                if (confirmDelete) Text("$deleteLabel? This can't be undone from the app.", color = Anylo.colors.danger)
                else {
                    fields.forEach { f -> AnyloField(f.label, values[f.key].orEmpty(), { values[f.key] = it }, keyboard = f.keyboard) }
                    extra()
                }
            }
        },
        dismissButton = {
            Row {
                if (onDelete != null && !confirmDelete) TextButton(onClick = { confirmDelete = true }) { Text(deleteLabel ?: "Delete", color = Anylo.colors.danger) }
                TextButton(onClick = { if (confirmDelete) confirmDelete = false else onClose() }) { Text(if (confirmDelete) "No" else "Cancel") }
            }
        },
        confirmButton = {
            if (confirmDelete) TextButton(enabled = !busy, onClick = { run { onDelete!!() } }) { Text("Yes, ${deleteLabel?.lowercase() ?: "delete"}", color = Anylo.colors.danger) }
            else TextButton(enabled = !busy, onClick = { run { onSave(values.toMap()) } }) { Text("Save") }
        },
    )
}
