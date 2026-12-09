package `in`.anylo.app.feature

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import `in`.anylo.app.core.CountLineDto
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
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
import `in`.anylo.app.core.CountDto
import `in`.anylo.app.core.CountLineReq
import `in`.anylo.app.core.CountReq
import `in`.anylo.app.core.CountRowDto
import `in`.anylo.app.core.Option
import `in`.anylo.app.core.PaidReq
import `in`.anylo.app.core.PurchaseLineReq
import `in`.anylo.app.core.PurchaseReq
import `in`.anylo.app.core.PurchaseRows
import `in`.anylo.app.core.SupplierPage
import `in`.anylo.app.core.SupplierReq
import `in`.anylo.app.print.money
import `in`.anylo.app.ui.Anylo
import `in`.anylo.app.ui.AnyloField
import `in`.anylo.app.ui.Card
import `in`.anylo.app.ui.ErrorBanner
import `in`.anylo.app.ui.PrimaryButton
import `in`.anylo.app.ui.SecondaryButton
import kotlinx.coroutines.launch
import java.math.BigDecimal
import java.util.UUID

private fun rs(v: String) = "₹" + money(v)
private fun qty(v: String?) = v?.toBigDecimalOrNull()?.stripTrailingZeros()?.toPlainString() ?: "—"

private data class PLine(val variantId: String, val name: String, val qty: String, val cost: String, val rate: String = "0")

@Composable
fun PurchasesScreen(app: AppState, onBack: () -> Unit) {
    var rows by remember { mutableStateOf<PurchaseRows?>(null) }
    var creating by remember { mutableStateOf(false) }
    var cancelling by remember { mutableStateOf<`in`.anylo.app.core.PurchaseRowDto?>(null) }
    var reload by remember { mutableStateOf(0) }
    LaunchedEffect(creating, reload) { if (!creating) runCatching { rows = app.session.buying.purchases() } }
    if (creating) { NewPurchaseScreen(app) { creating = false }; return }
    Screen("Purchases", onBack) {
        PrimaryButton("New purchase", { creating = true })
        rows?.items?.forEach { p ->
            val paidNow = BigDecimal(p.paid)
            val paidNote = when {
                p.status != "posted" -> p.status.replaceFirstChar { it.uppercase() }
                paidNow >= BigDecimal(p.total) -> "Paid in full"
                paidNow.signum() > 0 -> "Paid ${rs(p.paid)} with the bill"
                else -> "Not paid with the bill"
            }
            RowItem(p.supplierName + (p.billNo?.let { " · $it" } ?: ""), p.createdAt.take(10) + " · " + paidNote, rs(p.total),
                if (p.status != "cancelled" && app.can("purchase.manage")) ({ cancelling = p }) else null)
        }
        if (rows?.items?.isEmpty() == true) Text("Enter the bills from your suppliers here. Stock goes up and item costs stay right.", color = Anylo.colors.text2)
    }
    cancelling?.let { p ->
        EditDialog(app, "${p.supplierName} · ${rs(p.total)}", emptyList(), onClose = { cancelling = null; reload++ },
            deleteLabel = "Cancel this purchase", onDelete = { app.session.buying.cancelPurchase(p.id) },
            extra = { Text("Entered wrongly? Cancel it: its stock comes off and any payment made with it is reversed. Then enter it again.", color = Anylo.colors.text2) }) { }
    }
}

@Composable
private fun NewPurchaseScreen(app: AppState, onDone: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val key = remember { UUID.randomUUID().toString() } // one key per bill: a retry can't enter it twice
    var suppliers by remember { mutableStateOf<SupplierPage?>(null) }
    var supplierId by remember { mutableStateOf("") }
    var billNo by remember { mutableStateOf("") }
    val lines = remember { mutableStateListOf<PLine>() }
    var q by remember { mutableStateOf("") }
    var cash by remember { mutableStateOf("") }
    var upi by remember { mutableStateOf("") }
    var scanning by remember { mutableStateOf(false) }
    var scanNote by remember { mutableStateOf<String?>(null) }
    var shopState by remember { mutableStateOf<String?>(null) }
    var addingSupplier by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    suspend fun loadSuppliers() { runCatching { suppliers = app.session.buying.suppliers() } }
    LaunchedEffect(Unit) { loadSuppliers(); runCatching { shopState = app.session.api.shop().stateCode } }
    var results by remember { mutableStateOf(emptyList<Pair<String, PLine>>()) }
    LaunchedEffect(q) {
        if (q.length < 2) { results = emptyList(); return@LaunchedEffect }
        kotlinx.coroutines.delay(250)
        runCatching { app.session.catalogue.products(q) }.onSuccess { page ->
            results = page.items.flatMap { p -> p.variants.mapNotNull { v -> v.id?.let { id -> (p.name + (v.name?.let { " · $it" } ?: "")) to PLine(id, p.name + (v.name?.let { " · $it" } ?: ""), "1", v.costPrice.takeIf { BigDecimal(it).signum() > 0 }.orEmpty(), p.taxRate ?: "0") } } }
        }
    }
    fun add(l: PLine) {
        val i = lines.indexOfFirst { it.variantId == l.variantId }
        if (i >= 0) lines[i] = lines[i].copy(qty = (BigDecimal(lines[i].qty) + BigDecimal.ONE).toPlainString()) else lines.add(l)
    }
    fun addCode(code: String) {
        scope.launch {
            runCatching { app.session.catalogue.lookup(code) }.onSuccess { r ->
                val n = r.product.name + (r.variant.name?.let { " · $it" } ?: "")
                add(PLine(r.variant.id!!, n, "1", r.variant.costPrice.takeIf { BigDecimal(it).signum() > 0 }.orEmpty(), r.product.taxRate ?: "0"))
                scanNote = "Added $n · ${lines.size} items"; q = ""
            }.onFailure { scanNote = "No item has barcode $code."; error = scanNote }
        }
    }
    val ready = supplierId.isNotEmpty() && lines.isNotEmpty() && lines.all { it.qty.toBigDecimalOrNull()?.signum() == 1 && it.cost.toBigDecimalOrNull() != null }
    val supplier = suppliers?.items?.find { it.id == supplierId }
    // Same engine and settings as the server (no round-off on a supplier's bill), so Due matches to the paisa.
    val bill = if (!ready) null else runCatching {
        `in`.anylo.app.gst.GstEngine.compute(
            lines.map { `in`.anylo.app.gst.GstLine(BigDecimal(it.qty), BigDecimal(it.cost), BigDecimal(it.rate), priceIncludesTax = false) },
            supplyType = if (supplier?.stateCode != null && shopState != null && supplier.stateCode != shopState) "inter" else "intra",
            roundOff = false,
        )
    }.getOrNull()
    val paidNow = (cash.toBigDecimalOrNull() ?: BigDecimal.ZERO) + (upi.toBigDecimalOrNull() ?: BigDecimal.ZERO)
    val due = bill?.let { it.grandTotal - paidNow }
    Screen("New purchase", onDone) {
        ErrorBanner(error)
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f)) {
                Picker("Supplier", listOf(Option("", "Choose")) + suppliers?.items.orEmpty().map { Option(it.id, it.name) }, supplierId) { supplierId = it }
            }
            // Same 56dp height as the field, bottom-aligned, so the button sits level with the box (not its label).
            androidx.compose.material3.OutlinedButton(onClick = { addingSupplier = true }, Modifier.height(56.dp), shape = androidx.compose.foundation.shape.RoundedCornerShape(10.dp),
                border = androidx.compose.foundation.BorderStroke(1.dp, Anylo.colors.border)) {
                Text("New", fontWeight = FontWeight.SemiBold)
            }
        }
        AnyloField("Their bill no. (optional)", billNo, { billNo = it })
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AnyloField("Search items", q, { q = it }, Modifier.weight(1f).onScanEnter({ q }, ::addCode))
            VoiceSearchButton({ q = it.first() }, { error = it }, Modifier.size(56.dp))
            androidx.compose.material3.OutlinedIconButton(modifier = Modifier.size(56.dp), shape = androidx.compose.foundation.shape.RoundedCornerShape(10.dp),
                border = androidx.compose.foundation.BorderStroke(1.dp, Anylo.colors.border), onClick = { scanNote = null; scanning = true }) {
                Icon(Icons.Filled.QrCodeScanner, "Scan barcode")
            }
        }
        results.take(8).forEach { (label, l) -> RowItem(label, "Tap to add", null) { add(l); q = "" } }
        lines.forEachIndexed { i, l ->
            Card {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(l.name, Modifier.weight(1f), fontWeight = FontWeight.Medium)
                    TextButton(onClick = { lines.removeAt(i) }) { Text("Remove", color = Anylo.colors.text2) }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    AnyloField("Qty", l.qty, { v -> lines[i] = l.copy(qty = v) }, Modifier.weight(1f), keyboard = KeyboardType.Decimal)
                    AnyloField("Rate before GST ₹", l.cost, { v -> lines[i] = l.copy(cost = v) }, Modifier.weight(1.4f), keyboard = KeyboardType.Decimal)
                }
            }
        }
        if (lines.isNotEmpty()) {
            bill?.let { b ->
                Card {
                    BillRow("Before GST", rs(b.taxableTotal.toPlainString()))
                    BillRow("GST", rs((b.cgstTotal + b.sgstTotal + b.igstTotal + b.cessTotal).toPlainString()))
                    BillRow("Bill total", rs(b.grandTotal.toPlainString()), bold = true)
                }
            }
            Text("Paid now", fontWeight = FontWeight.SemiBold)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AnyloField("Cash ₹", cash, { cash = it }, Modifier.weight(1f), keyboard = KeyboardType.Decimal)
                AnyloField("UPI ₹", upi, { upi = it }, Modifier.weight(1f), keyboard = KeyboardType.Decimal)
            }
            bill?.let { b ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SecondaryButton("All cash", { cash = b.grandTotal.toPlainString(); upi = "" }, Modifier.weight(1f))
                    SecondaryButton("All UPI", { upi = b.grandTotal.toPlainString(); cash = "" }, Modifier.weight(1f))
                }
            }
            due?.let {
                Text(
                    when {
                        it.signum() < 0 -> "Paid is more than the bill by ${rs(it.negate().toPlainString())}"
                        it.signum() == 0 -> "Fully paid"
                        else -> "Due to ${supplier?.name ?: "supplier"}: ${rs(it.toPlainString())} (pay later from Suppliers)"
                    },
                    color = if ((it.signum()) < 0) Anylo.colors.danger else Anylo.colors.text2, fontWeight = FontWeight.Medium,
                )
            }
            PrimaryButton("Post · stock in", {
                scope.launch {
                    busy = true
                    val paidList = listOfNotNull(
                        cash.toBigDecimalOrNull()?.takeIf { it.signum() > 0 }?.let { PaidReq("cash", it.toPlainString()) },
                        upi.toBigDecimalOrNull()?.takeIf { it.signum() > 0 }?.let { PaidReq("upi", it.toPlainString()) },
                    )
                    val req = PurchaseReq(supplierId, billNo.ifBlank { null }, lines.map { PurchaseLineReq(it.variantId, it.qty, it.cost) }, true,
                        paidList, key)
                    runCatching { app.session.buying.create(req) }.onSuccess { onDone() }.onFailure { error = app.session.messageOf(it) }
                    busy = false
                }
            }, loading = busy, enabled = ready && (due?.signum() ?: 0) >= 0)
        }
    }
    if (scanning) BarcodeScanner(continuous = true, onCode = ::addCode, onClose = { scanning = false }, status = scanNote)
    if (addingSupplier) {
        var name by remember { mutableStateOf("") }
        var phone by remember { mutableStateOf("") }
        AlertDialog(onDismissRequest = { addingSupplier = false }, title = { Text("Add supplier") },
            dismissButton = { TextButton(onClick = { addingSupplier = false }) { Text("Cancel") } },
            confirmButton = {
                TextButton(enabled = name.isNotBlank(), onClick = {
                    scope.launch {
                        runCatching { app.session.buying.addSupplier(SupplierReq(name.trim(), phone.ifBlank { null })) }
                            .onSuccess { supplierId = it.id; addingSupplier = false; loadSuppliers() }.onFailure { error = app.session.messageOf(it); addingSupplier = false }
                    }
                }) { Text("Save") }
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    AnyloField("Supplier name", name, { name = it })
                    AnyloField("Mobile (optional)", phone, { phone = it }, keyboard = KeyboardType.Phone)
                }
            })
    }
}

@Composable
private fun BillRow(label: String, value: String, bold: Boolean = false) {
    Row(Modifier.fillMaxWidth()) {
        Text(label, Modifier.weight(1f), color = if (bold) Anylo.colors.text else Anylo.colors.text2, fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal)
        Text(value, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal)
    }
}

private fun countStatus(s: String) = when (s) { "open" -> "In progress"; "posted" -> "Done · stock updated"; "cancelled" -> "Cancelled"; else -> s }

@Composable
fun StockCountScreen(app: AppState, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var counts by remember { mutableStateOf<List<CountRowDto>?>(null) }
    var openId by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(openId) { if (openId == null) runCatching { counts = app.session.buying.counts() } }
    openId?.let { CountSheetScreen(app, it) { openId = null }; return }
    Screen("Stock count", onBack) {
        ErrorBanner(error)
        Text("1. Start a count. 2. Scan each item on the shelf (every scan adds one), or tap an item and type how many. " +
            "3. Tap Post: stock is set to what you counted. Items you don't count are left alone.", color = Anylo.colors.text2)
        PrimaryButton("Start a count", {
            scope.launch { runCatching { app.session.buying.startCount(CountReq("Stock count")) }.onSuccess { openId = it.id }.onFailure { error = app.session.messageOf(it) } }
        })
        counts?.forEach { c -> RowItem(c.name, "${c.counted} of ${c.items} counted · ${countStatus(c.status)}", null) { openId = c.id } }
    }
}

private enum class CountFilter(val label: String) { All("All"), NotCounted("Not counted"), Counted("Counted"), Different("Different") }

@Composable
private fun CountSheetScreen(app: AppState, id: String, onBack: () -> Unit) {
    androidx.activity.compose.BackHandler(onBack = onBack) // phone back button closes this page, like the arrow
    val scope = rememberCoroutineScope()
    var c by remember { mutableStateOf<CountDto?>(null) }
    var editing by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var q by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf(CountFilter.All) }
    var scanning by remember { mutableStateOf(false) }
    var confirmPost by remember { mutableStateOf(false) }
    var confirmCancel by remember { mutableStateOf(false) }
    suspend fun load() { runCatching { c = app.session.buying.count(id) } }
    LaunchedEffect(id) { load() }
    val sheet = c ?: return Screen("Stock count", onBack) { Text("Loading…", color = Anylo.colors.text2) }
    val open = sheet.status == "open"

    /** Updates just the one line from the server's answer: no reload of the whole shop after every scan. */
    fun apply(line: CountLineDto) {
        c = sheet.copy(lines = sheet.lines.map { if (it.variantId == line.variantId) it.copy(counted = line.counted) else it })
            .let { s -> s.copy(counted = s.lines.count { it.counted != null }) }
    }
    fun addCode(code: String) {
        scope.launch {
            runCatching { app.session.buying.countLine(id, CountLineReq(code = code, add = "1")) }
                .onSuccess { apply(it); message = "${it.name}: ${qty(it.counted)} counted"; q = "" }
                .onFailure { message = app.session.messageOf(it) }
        }
    }
    val different = sheet.lines.count { l -> l.counted != null && BigDecimal(l.counted).compareTo(BigDecimal(l.expected)) != 0 }
    val shown = sheet.lines.filter { l ->
        (q.isBlank() || l.name.contains(q, true) || l.variantName?.contains(q, true) == true) && when (filter) {
            CountFilter.All -> true
            CountFilter.NotCounted -> l.counted == null
            CountFilter.Counted -> l.counted != null
            CountFilter.Different -> l.counted != null && BigDecimal(l.counted).compareTo(BigDecimal(l.expected)) != 0
        }
    }
    Column(Modifier.fillMaxSize().background(Anylo.colors.bg).statusBarsPadding().padding(horizontal = 20.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
            Column(Modifier.weight(1f)) {
                Text(sheet.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text("${sheet.counted} of ${sheet.lines.size} counted · ${countStatus(sheet.status)}", color = Anylo.colors.text2)
            }
        }
        message?.let { Text(it, color = Anylo.colors.primary, modifier = Modifier.padding(vertical = 4.dp)) }
        if (open) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                PrimaryButton("Scan items", { message = null; scanning = true }, Modifier.weight(1f))
                SecondaryButton("Post count", { if (sheet.counted > 0) confirmPost = true else message = "Count at least one item first." }, Modifier.weight(1f))
            }
        }
        AnyloField("Find an item, or use a scanner gun", q, { q = it }, Modifier.fillMaxWidth().onScanEnter({ q }) { code -> if (open) addCode(code) })
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 8.dp)) {
            items(CountFilter.entries.toList()) { f ->
                FilterChip(selected = filter == f, onClick = { filter = f },
                    label = { Text(if (f == CountFilter.Different) "${f.label} ($different)" else f.label) })
            }
        }
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(shown, key = { it.variantId }) { l ->
                val diff = l.counted?.let { BigDecimal(it) - BigDecimal(l.expected) }
                RowItem(l.name + (l.variantName?.let { " · $it" } ?: ""),
                    "Expected ${qty(l.expected)}" + (diff?.let { " · diff ${if (it.signum() > 0) "+" else ""}${qty(it.toPlainString())}" } ?: ""),
                    l.counted?.let(::qty) ?: "—", if (open) ({ editing = l.variantId }) else null)
            }
            item {
                if (open) TextButton(onClick = { confirmCancel = true }, modifier = Modifier.padding(vertical = 16.dp)) {
                    Text("Cancel this count", color = Anylo.colors.danger)
                }
            }
        }
    }
    if (scanning) BarcodeScanner(continuous = true, onCode = ::addCode, onClose = { scanning = false }, status = message)
    if (confirmPost) AlertDialog(onDismissRequest = { confirmPost = false }, title = { Text("Update stock?") },
        text = { Text("Stock will be set to what you counted for ${sheet.counted} items ($different are different from Anylo). Items you didn't count stay as they are.") },
        dismissButton = { TextButton(onClick = { confirmPost = false }) { Text("Not yet") } },
        confirmButton = {
            TextButton(onClick = {
                confirmPost = false
                scope.launch { runCatching { c = app.session.buying.postCount(id) }.onSuccess { message = "Stock updated" }.onFailure { message = app.session.messageOf(it) } }
            }) { Text("Update stock") }
        })
    if (confirmCancel) AlertDialog(onDismissRequest = { confirmCancel = false }, title = { Text("Cancel this count?") },
        text = { Text("Nothing changes in your stock. The count is kept as cancelled.") },
        dismissButton = { TextButton(onClick = { confirmCancel = false }) { Text("Keep counting") } },
        confirmButton = {
            TextButton(onClick = {
                confirmCancel = false
                scope.launch { runCatching { app.session.buying.cancelCount(id) }.onSuccess { onBack() }.onFailure { message = app.session.messageOf(it) } }
            }) { Text("Cancel count", color = Anylo.colors.danger) }
        })
    editing?.let { vid ->
        var value by remember(vid) { mutableStateOf(sheet.lines.find { it.variantId == vid }?.counted?.let(::qty).orEmpty()) }
        AlertDialog(onDismissRequest = { editing = null }, title = { Text(sheet.lines.find { it.variantId == vid }?.name ?: "Counted") },
            dismissButton = { TextButton(onClick = { editing = null }) { Text("Cancel") } },
            confirmButton = {
                TextButton(enabled = value.toBigDecimalOrNull() != null, onClick = {
                    scope.launch { runCatching { app.session.buying.countLine(id, CountLineReq(variantId = vid, counted = value)) }.onSuccess { apply(it); editing = null }.onFailure { message = app.session.messageOf(it) } }
                }) { Text("Save") }
            },
            text = { AnyloField("How many on the shelf", value, { value = it }, keyboard = KeyboardType.Decimal) })
    }
}
