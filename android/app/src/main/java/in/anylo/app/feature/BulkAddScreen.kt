package `in`.anylo.app.feature

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import `in`.anylo.app.AppState
import `in`.anylo.app.core.CategoryDto
import `in`.anylo.app.core.ImportResultDto
import `in`.anylo.app.core.Option
import `in`.anylo.app.core.RateDto
import `in`.anylo.app.core.UnitDto
import `in`.anylo.app.ui.AnyloField
import `in`.anylo.app.ui.Anylo
import `in`.anylo.app.ui.Card
import `in`.anylo.app.ui.ErrorBanner
import `in`.anylo.app.ui.PrimaryButton
import `in`.anylo.app.ui.SecondaryButton
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody

private data class BulkRow(val name: String = "", val price: String = "", val stock: String = "", val barcode: String = "")

/** A CSV cell, quoted only when it has to be. */
private fun cell(v: String) = if (v.any { it == ',' || it == '"' || it == '\n' }) "\"" + v.replace("\"", "\"\"") + "\"" else v

/**
 * Many items at once, on the phone: type rows, or pick an Excel/CSV file. Both go through the same
 * import the website uses (a dry run first, so nothing is saved until every row is fine).
 */
@Composable
fun BulkAddScreen(app: AppState, onDone: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val tracking = !app.featureOff("stock")
    val rows = remember { mutableStateListOf(*Array(5) { BulkRow() }) }
    var cats by remember { mutableStateOf(emptyList<CategoryDto>()) }
    var rates by remember { mutableStateOf(emptyList<RateDto>()) }
    var units by remember { mutableStateOf(emptyList<UnitDto>()) }
    var category by remember { mutableStateOf("") }
    var rate by remember { mutableStateOf("") }
    var unit by remember { mutableStateOf("NOS") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var preview by remember { mutableStateOf<Pair<ImportResultDto, Pair<ByteArray, String>>?>(null) }
    var done by remember { mutableStateOf<String?>(null) }
    var scanRow by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(Unit) {
        runCatching { cats = app.session.catalogue.categories() }
        runCatching { rates = app.session.catalogue.rates() }
        runCatching { units = app.session.catalogue.units() }
    }

    fun part(bytes: ByteArray, name: String) =
        MultipartBody.Part.createFormData("file", name, bytes.toRequestBody((if (name.endsWith(".xlsx")) "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" else "text/csv").toMediaType()))

    /** Dry run: shows what would happen, or which rows need fixing. */
    fun check(bytes: ByteArray, name: String) {
        scope.launch {
            busy = true; error = null
            runCatching { app.session.catalogue.importItems(part(bytes, name), dryRun = true) }
                .onSuccess { r ->
                    if (r.errors == 0) preview = r to (bytes to name)
                    else error = r.rows.filter { it.errors.isNotEmpty() }.take(6).joinToString("\n") { "Row ${it.row - 1}: ${it.name.ifBlank { "(no name)" }} · ${it.errors.joinToString()}" }
                }
                .onFailure { error = app.session.messageOf(it) }
            busy = false
        }
    }
    fun commit(bytes: ByteArray, name: String) {
        scope.launch {
            busy = true
            runCatching { app.session.catalogue.importItems(part(bytes, name), dryRun = false) }
                .onSuccess { r -> preview = null; done = "Added ${r.creates} items" + if (r.updates > 0) ", updated ${r.updates}." else "." }
                .onFailure { error = app.session.messageOf(it); preview = null }
            busy = false
        }
    }

    val pickFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        uri ?: return@rememberLauncherForActivityResult
        val name = ctx.contentResolver.query(uri, null, null, null, null)?.use { c ->
            val i = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME); if (i >= 0 && c.moveToFirst()) c.getString(i) else null
        } ?: "items.xlsx"
        val bytes = runCatching { ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull()
        if (bytes == null) error = "Couldn't read that file." else check(bytes, name)
    }
    val saveTemplate = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")) { uri: Uri? ->
        uri ?: return@rememberLauncherForActivityResult
        scope.launch {
            runCatching {
                val bytes = app.session.catalogue.importTemplate().bytes()
                ctx.contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
            }.onSuccess { done = "Template saved. Fill it in Excel or Google Sheets, then tap Import from file." }.onFailure { error = app.session.messageOf(it) }
        }
    }

    Screen("Add many items", onDone) {
        ErrorBanner(error)
        Card {
            Text("From a file", fontWeight = FontWeight.SemiBold)
            Text("Pick an Excel or CSV file with your items. Use our template so the columns match.", color = Anylo.colors.text2)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PrimaryButton("Import from file", { pickFile.launch(arrayOf("text/csv", "text/comma-separated-values", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream")) }, Modifier.weight(1f))
                SecondaryButton("Save template", { saveTemplate.launch("anylo-items-template.xlsx") }, Modifier.weight(1f))
            }
        }
        Text("Or type them here", fontWeight = FontWeight.SemiBold)
        Text("These apply to every row below.", color = Anylo.colors.text2)
        Picker("Category", listOf(Option("", "No category")) + cats.map { Option(it.name, it.name) }, category) { category = it }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            androidx.compose.foundation.layout.Column(Modifier.weight(1f)) {
                Picker("GST", listOf(Option("", "Shop default")) + rates.map { Option(it.rate, it.label) }.distinctBy { it.value }, rate) { rate = it }
            }
            androidx.compose.foundation.layout.Column(Modifier.weight(1f)) {
                Picker("Unit", units.map { Option(it.code, it.label) }.ifEmpty { listOf(Option("NOS", "Pieces")) }, unit) { unit = it }
            }
        }
        rows.forEachIndexed { i, r ->
            Card {
                Text("Item ${i + 1}", color = Anylo.colors.text2)
                AnyloField("Name", r.name, { rows[i] = r.copy(name = it) })
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
                    AnyloField("Price ₹", r.price, { rows[i] = r.copy(price = it) }, Modifier.weight(1f), keyboard = KeyboardType.Decimal)
                    if (tracking) AnyloField("Stock", r.stock, { rows[i] = r.copy(stock = it) }, Modifier.weight(1f), keyboard = KeyboardType.Decimal)
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    AnyloField("Barcode (optional)", r.barcode, { rows[i] = r.copy(barcode = it.trim()) }, Modifier.weight(1f))
                    IconButton(onClick = { scanRow = i }, Modifier.padding(top = 22.dp)) { Icon(Icons.Filled.QrCodeScanner, "Scan barcode") }
                }
            }
        }
        SecondaryButton("Add 5 more rows", { repeat(5) { rows.add(BulkRow()) } })
        val filled = rows.filter { it.name.isNotBlank() }
        PrimaryButton(if (filled.isEmpty()) "Save items" else "Save ${filled.size} items", {
            val header = "name,category,gst_rate,unit,sale_price,opening_stock,barcode"
            val csv = (listOf(header) + filled.map { r ->
                listOf(r.name.trim(), category, rate, unit, r.price.trim(), if (tracking) r.stock.trim() else "", r.barcode).joinToString(",", transform = ::cell)
            }).joinToString("\n")
            check(csv.toByteArray(), "items.csv")
        }, loading = busy, enabled = filled.isNotEmpty())
    }
    scanRow?.let { i -> BarcodeScanner(continuous = false, onCode = { rows[i] = rows[i].copy(barcode = it) }, onClose = { scanRow = null }) }
    preview?.let { (r, file) ->
        AlertDialog(onDismissRequest = { preview = null }, title = { Text("Ready to add") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("${r.creates} new items." + if (r.unchanged > 0) " ${r.unchanged} already the same (skipped)." else "")
                    if (r.updates > 0) {
                        Text("Warning: ${r.updates} item(s) you already have will be overwritten:", color = Anylo.colors.warning, fontWeight = FontWeight.SemiBold)
                        r.rows.filter { it.action == "update" }.forEach { Text("• ${it.name}: ${it.changes.joinToString(", ")}", style = MaterialTheme.typography.bodySmall) }
                    }
                    r.rows.flatMap { row -> row.warnings.map { "Row ${row.row - 1}: $it" } }.forEach { Text(it, color = Anylo.colors.warning, style = MaterialTheme.typography.bodySmall) }
                }
            },
            dismissButton = { TextButton(onClick = { preview = null }) { Text("Not yet") } },
            confirmButton = { TextButton(enabled = r.creates + r.updates > 0, onClick = { commit(file.first, file.second) }) { Text(if (r.updates > 0) "Add and overwrite" else "Add them") } })
    }
    done?.let { msg ->
        AlertDialog(onDismissRequest = { done = null }, title = { Text("Done") }, text = { Text(msg) },
            confirmButton = { TextButton(onClick = { val wasImport = msg.startsWith("Added"); done = null; if (wasImport) onDone() }) { Text("OK") } })
    }
}
