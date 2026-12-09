package `in`.anylo.app.feature

import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Switch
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
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import `in`.anylo.app.AnyloApp
import `in`.anylo.app.AppState
import `in`.anylo.app.core.AssignReq
import `in`.anylo.app.core.LabelItemReq
import `in`.anylo.app.core.LabelsReq
import `in`.anylo.app.core.ProductDto
import `in`.anylo.app.print.LabelData
import `in`.anylo.app.print.labelsBitmap
import `in`.anylo.app.print.money
import `in`.anylo.app.ui.AnyloField
import `in`.anylo.app.ui.Anylo
import `in`.anylo.app.ui.Card
import `in`.anylo.app.ui.ErrorBanner
import `in`.anylo.app.ui.PrimaryButton
import `in`.anylo.app.ui.SecondaryButton
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

private data class Pick(val variantId: String, val name: String, val variant: String?, val price: String, val mrp: String?, val barcode: String?, val copies: Int = 1)

private val LAYOUTS = listOf("a4_24" to "A4 · 24 labels", "a4_65" to "A4 · 65 labels", "roll_50x25" to "Sticker roll 50×25")

/** Barcode stickers: pick items and copies, then the Bluetooth printer or a PDF. Items without a barcode get one. */
@Composable
fun LabelsScreen(app: AppState, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val printer = (ctx.applicationContext as AnyloApp).printer
    var q by remember { mutableStateOf("") }
    var found by remember { mutableStateOf(emptyList<ProductDto>()) }
    val picks = remember { mutableStateListOf<Pick>() }
    var showMrp by remember { mutableStateOf(true) }
    var layout by remember { mutableStateOf("a4_24") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(q) {
        if (q.length < 2) { found = emptyList(); return@LaunchedEffect }
        kotlinx.coroutines.delay(250)
        runCatching { app.session.catalogue.products(q).items }.onSuccess { found = it }
    }
    fun add(p: ProductDto) {
        p.variants.forEach { v ->
            val id = v.id ?: return@forEach
            if (picks.none { it.variantId == id }) picks.add(Pick(id, p.name, v.name, v.salePrice, v.mrp, v.barcode))
        }
        q = ""
    }
    val missing = picks.count { it.barcode.isNullOrBlank() }

    /** Saves barcodes for items that have none, so the stickers and the items match. */
    suspend fun withBarcodes(): List<Pick> {
        if (missing == 0) return picks.toList()
        val saved = app.session.catalogue.assignBarcodes(AssignReq(picks.map { it.variantId })).associateBy { it.id }
        picks.replaceAll { p -> p.copy(barcode = saved[p.variantId]?.barcode ?: p.barcode) }
        return picks.toList()
    }

    Screen("Print labels", onBack) {
        ErrorBanner(error)
        note?.let { Text(it, color = Anylo.colors.success, fontWeight = FontWeight.Medium) }
        Text("Stick a barcode on every item, then scan it at Sell.", color = Anylo.colors.text2)
        AnyloField("Find an item to add", q, { q = it })
        found.take(8).forEach { p -> RowItem(p.name, "${p.variants.size} size(s) · tap to add", null) { add(p) } }
        picks.forEachIndexed { i, p ->
            Card {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(p.name + (p.variant?.let { " · $it" } ?: ""), fontWeight = FontWeight.Medium)
                        Text("₹${money(p.price)} · " + (p.barcode ?: "no barcode yet"), color = Anylo.colors.text2)
                    }
                    TextButton(onClick = { if (p.copies > 1) picks[i] = p.copy(copies = p.copies - 1) else picks.removeAt(i) }) { Text("−", fontWeight = FontWeight.Bold) }
                    Text("${p.copies}", fontWeight = FontWeight.SemiBold)
                    TextButton(onClick = { picks[i] = p.copy(copies = p.copies + 1) }) { Text("+", fontWeight = FontWeight.Bold) }
                }
            }
        }
        if (picks.isEmpty()) return@Screen
        if (missing > 0) Text("$missing item(s) have no barcode yet: Anylo will make one and save it on the item.", color = Anylo.colors.warning)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Show MRP when it's higher than the price", Modifier.weight(1f))
            Switch(checked = showMrp, onCheckedChange = { showMrp = it })
        }
        val total = picks.sumOf { it.copies }
        Text("On the Bluetooth printer", fontWeight = FontWeight.SemiBold)
        PrimaryButton("Print $total label(s)", {
            scope.launch {
                busy = true; error = null; note = null
                runCatching {
                    val ready = withBarcodes()
                    val labels = ready.flatMap { p -> List(p.copies) { LabelData(p.name, p.variant, p.barcode!!, p.price, p.mrp.takeIf { showMrp }) } }
                    printer.print { labelsBitmap(labels, printer.paperDots) }.getOrThrow()
                }.onSuccess { note = "Printed. Cut along the dashed lines." }.onFailure { error = it.message ?: app.session.messageOf(it) }
                busy = false
            }
        }, loading = busy)
        Text("As a PDF (sticker sheets)", fontWeight = FontWeight.SemiBold)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(vertical = 2.dp)) {
            LAYOUTS.forEach { (k, label) -> FilterChip(selected = layout == k, onClick = { layout = k }, label = { Text(label) }) }
        }
        SecondaryButton("Make PDF and share", {
            scope.launch {
                busy = true; error = null
                runCatching {
                    withBarcodes()
                    val body = app.session.catalogue.labels(LabelsReq(picks.map { LabelItemReq(it.variantId, it.copies) }, layout, showMrp))
                    val file = withContext(Dispatchers.IO) { File(ctx.cacheDir, "labels/anylo-labels.pdf").also { it.parentFile?.mkdirs(); it.writeBytes(body.bytes()) } }
                    val uri = FileProvider.getUriForFile(ctx, ctx.packageName + ".files", file)
                    ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("application/pdf").putExtra(Intent.EXTRA_STREAM, uri)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), "Print or share labels"))
                }.onFailure { error = app.session.messageOf(it) }
                busy = false
            }
        })
    }
}
