package `in`.anylo.app.feature

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import `in`.anylo.app.AppState
import `in`.anylo.app.core.CancelReq
import `in`.anylo.app.core.InvoicePage
import `in`.anylo.app.core.CreditNoteReq
import `in`.anylo.app.core.Receipt
import `in`.anylo.app.core.ReturnLineReq
import `in`.anylo.app.print.money
import `in`.anylo.app.ui.Anylo
import `in`.anylo.app.ui.AnyloField
import `in`.anylo.app.ui.Card
import `in`.anylo.app.ui.ErrorBanner
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.math.BigDecimal
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter

private fun whenText(iso: String, pattern: String) = runCatching { OffsetDateTime.parse(iso).format(DateTimeFormatter.ofPattern(pattern)) }.getOrDefault("")

@Composable
fun SalesScreen(app: AppState, onEditBill: () -> Unit = {}) {
    var openId by remember { mutableStateOf<String?>(null) }
    var q by remember { mutableStateOf("") }
    var days by remember { mutableStateOf(0L) } // 0 = today
    var page by remember { mutableStateOf<InvoicePage?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(q, days, openId) {
        if (openId != null) return@LaunchedEffect
        delay(250) // let typing settle
        val today = LocalDate.now()
        runCatching { app.session.sales.list(q.ifBlank { null }, today.minusDays(days).toString(), today.toString()) }
            .onSuccess { page = it; error = null }.onFailure { error = app.session.messageOf(it) }
    }
    openId?.let { InvoiceScreen(app, it, onEditBill = { openId = null; onEditBill() }) { openId = null }; return }

    Column(Modifier.fillMaxSize().statusBarsPadding().padding(horizontal = 20.dp)) {
        Spacer(Modifier.height(20.dp))
        Text("Sales", style = MaterialTheme.typography.headlineMedium)
        page?.let { Text("${it.total} bill${if (it.total == 1) "" else "s"} · ₹${money(it.salesTotal)}", color = Anylo.colors.text2) }
        Spacer(Modifier.height(12.dp))
        AnyloField("Search", q, { q = it }, hint = "Bill number, customer name or mobile")
        Row(Modifier.padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(0L to "Today", 6L to "7 days", 29L to "30 days").forEach { (d, label) -> FilterChip(selected = days == d, onClick = { days = d }, label = { Text(label) }) }
        }
        ErrorBanner(error)
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(page?.items.orEmpty(), key = { it.id }) { inv ->
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Anylo.colors.surface).clickable { openId = inv.id }.padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(inv.number, fontWeight = FontWeight.Medium)
                        Text(listOfNotNull(whenText(inv.issuedAt, "dd MMM, hh:mm a"), inv.buyerName ?: inv.buyerPhone).joinToString(" · "),
                            color = Anylo.colors.text2, style = MaterialTheme.typography.bodyMedium)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text("₹${money(inv.grandTotal)}", fontWeight = FontWeight.SemiBold)
                        when {
                            inv.status == "cancelled" -> Pill("Cancelled")
                            inv.returnPending -> Pill("Return waiting")
                            BigDecimal(inv.returnedTotal).signum() > 0 -> Pill("Returned ₹${money(inv.returnedTotal)}")
                            BigDecimal(inv.dueTotal).signum() > 0 -> Pill("Due ₹${money(inv.dueTotal)}")
                            else -> Text(inv.methods.joinToString(" + ") { it.uppercase() }, color = Anylo.colors.text2, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun InvoiceScreen(app: AppState, id: String, onEditBill: () -> Unit, onBack: () -> Unit) {
    androidx.activity.compose.BackHandler(onBack = onBack) // phone back button closes this page, like the arrow
    val scope = rememberCoroutineScope()
    val cart = (androidx.compose.ui.platform.LocalContext.current.applicationContext as `in`.anylo.app.AnyloApp).cart
    var r by remember { mutableStateOf<Receipt?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var cancelling by remember { mutableStateOf(false) }
    var returning by remember { mutableStateOf(false) }
    LaunchedEffect(id) { runCatching { app.session.sales.get(id) }.onSuccess { r = it }.onFailure { error = app.session.messageOf(it) } }

    Column(Modifier.fillMaxSize().background(Anylo.colors.bg).statusBarsPadding().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
            Text(r?.number ?: "Bill", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
            if (r?.status == "issued" && app.can("credit_note.create") && r?.lines?.any { BigDecimal(it.returnedQty) < BigDecimal(it.qty) } == true)
                TextButton(onClick = { returning = true }) { Text("Return") }
            if (r?.status == "issued" && app.can("invoice.edit") && r?.lines?.all { BigDecimal(it.returnedQty).signum() == 0 } == true)
                TextButton(onClick = { r?.let { editIntoCart(cart, it); onEditBill() } }) { Text("Edit") }
            if (r?.status == "issued" && app.can("invoice.cancel")) TextButton(onClick = { cancelling = true }) { Text("Cancel bill", color = Anylo.colors.danger) }
        }
        ErrorBanner(error)
        message?.let { Text(it, color = Anylo.colors.text2) }
        val bill = r ?: return@Column
        ReceiptActions(app, bill) { message = it }
        Card {
            Text(if (bill.status == "cancelled") "${bill.title} · CANCELLED" else bill.title + if (bill.isEdited) " · Edited" else "", fontWeight = FontWeight.Bold)
            Text(whenText(bill.issuedAt, "dd MMM yyyy, hh:mm a"), color = Anylo.colors.text2)
            bill.cancelReason?.let { Text("Reason: $it", color = Anylo.colors.danger) }
            if (BigDecimal(bill.returnedTotal).signum() > 0) Text("Returned · ₹${money(bill.returnedTotal)} refunded or credited", color = Anylo.colors.danger, fontWeight = FontWeight.SemiBold)
            if (bill.returnPending) Text("A return on this bill is waiting for the owner or manager to approve (Home → Approvals). Stock comes back once approved.", color = Anylo.colors.warning)
            bill.buyer?.let { b -> Text("Bill to: " + listOfNotNull(b.name, b.phone, b.gstin).joinToString(" · ")) }
            bill.lines.forEach { l ->
                Row {
                    Column(Modifier.weight(1f)) {
                        Text(if (l.variantName != null) "${l.name} (${l.variantName})" else l.name)
                        Text("${BigDecimal(l.qty).stripTrailingZeros().toPlainString()} ${l.unit.lowercase()} × ₹${money(l.unitPrice)}", color = Anylo.colors.text2, style = MaterialTheme.typography.bodySmall)
                        if (BigDecimal(l.returnedQty).signum() > 0) Text("Returned ${BigDecimal(l.returnedQty).stripTrailingZeros().toPlainString()} ${l.unit.lowercase()}", color = Anylo.colors.danger, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
                    }
                    Text("₹${money(l.lineTotal)}")
                }
            }
            val t = bill.totals
            if (bill.taxSummary.isNotEmpty()) {
                TotalRow("Taxable", t.taxableTotal)
                if (bill.supplyType == "inter") TotalRow("IGST", t.igstTotal) else { TotalRow("CGST", t.cgstTotal); TotalRow(bill.stateTaxLabel, t.sgstTotal) }
            }
            if (BigDecimal(t.roundOff).signum() != 0) TotalRow("Round off", t.roundOff)
            Row { Text("Total", Modifier.weight(1f), fontWeight = FontWeight.Bold); Text("₹${money(t.grandTotal)}", fontWeight = FontWeight.Bold) }
            bill.payments.forEach { TotalRow("Paid · ${it.method.uppercase()}", it.amount) }
            if (BigDecimal(t.dueTotal).signum() > 0) TotalRow("Balance due", t.dueTotal)
            Text(bill.amountInWords, color = Anylo.colors.text2, style = MaterialTheme.typography.bodySmall)
        }
    }

    if (returning) r?.let { bill ->
        ReturnDialog(app, bill, onClose = { returning = false }) { msg -> message = msg; scope.launch { runCatching { app.session.sales.get(id) }.onSuccess { r = it } } }
    }
    if (cancelling) {
        var reason by remember { mutableStateOf("") }
        AlertDialog(onDismissRequest = { cancelling = false }, title = { Text("Cancel this bill?") },
            dismissButton = { TextButton(onClick = { cancelling = false }) { Text("Keep") } },
            confirmButton = {
                TextButton(enabled = reason.trim().length >= 3, onClick = {
                    scope.launch {
                        runCatching { app.session.sales.cancel(id, CancelReq(reason.trim())) }
                            .onSuccess { r = it; cancelling = false }.onFailure { error = app.session.messageOf(it); cancelling = false }
                    }
                }) { Text("Cancel bill", color = Anylo.colors.danger) }
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Stock and payments are reversed. The bill number is kept for GST records.", color = Anylo.colors.text2)
                    AnyloField("Reason", reason, { reason = it })
                }
            })
    }
}

@Composable
private fun TotalRow(label: String, amount: String) {
    Row { Text(label, Modifier.weight(1f), color = Anylo.colors.text2); Text("₹${money(amount)}", color = Anylo.colors.text2) }
}

@Composable
private fun ReturnDialog(app: AppState, r: Receipt, onClose: () -> Unit, onDone: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    val key = remember { java.util.UUID.randomUUID().toString() }
    val qty = remember { mutableStateMapOf<String, String>() }
    var refund by remember { mutableStateOf("cash") }
    var restock by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    val lines = r.lines.mapNotNull { l -> qty[l.id]?.toBigDecimalOrNull()?.takeIf { it.signum() > 0 }?.let { ReturnLineReq(l.id, it.toPlainString()) } }
    AlertDialog(onDismissRequest = onClose, title = { Text("Return items") },
        dismissButton = { TextButton(onClick = onClose) { Text("Cancel") } },
        confirmButton = {
            TextButton(enabled = lines.isNotEmpty(), onClick = {
                scope.launch {
                    runCatching { app.session.money.creditNote(CreditNoteReq(r.id, lines, refund, restock, key)) }
                        .onSuccess { onDone(if (it.approvalRequired) "Return sent to the owner or manager to approve." else "Return saved as ${it.number}."); onClose() }
                        .onFailure { error = app.session.messageOf(it) }
                }
            }) { Text("Save return") }
        },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                ErrorBanner(error)
                r.lines.forEach { l ->
                    val left = BigDecimal(l.qty) - BigDecimal(l.returnedQty)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(l.name, fontWeight = FontWeight.Medium)
                            Text("${left.stripTrailingZeros().toPlainString()} can be returned", color = Anylo.colors.text2, style = MaterialTheme.typography.bodySmall)
                        }
                        AnyloField("Qty", qty[l.id].orEmpty(), { v -> qty[l.id] = v.filter { it.isDigit() || it == '.' } }, Modifier.width(90.dp),
                            keyboard = androidx.compose.ui.text.input.KeyboardType.Decimal, enabled = left.signum() > 0)
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("cash" to "Cash", "upi" to "UPI", "store_credit" to "Store credit").forEach { (m, label) ->
                        if (m != "store_credit" || r.customerId != null) FilterChip(selected = refund == m, onClick = { refund = m }, label = { Text(label) })
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Put items back in stock", Modifier.weight(1f)); androidx.compose.material3.Switch(restock, { restock = it })
                }
            }
        })
}


/** Puts a saved bill back on Sell so the owner can change it; saving then updates the same bill number. */
private fun editIntoCart(cart: `in`.anylo.app.core.Cart, r: `in`.anylo.app.core.Receipt) {
    val lines = r.lines.map { l ->
        `in`.anylo.app.core.CartLine(
            key = java.util.UUID.randomUUID().toString(), variantId = l.variantId,
            custom = if (l.variantId == null) `in`.anylo.app.core.CustomItem(l.name, l.taxRateId, l.hsn, l.unit) else null,
            name = l.name, variantName = l.variantName, unit = l.unit, qty = l.qty, unitPrice = l.unitPrice, salePrice = l.unitPrice,
            rate = l.taxRate, inclusive = l.priceIncludesTax ?: true,
        )
    }
    val b = r.buyer
    cart.load(
        `in`.anylo.app.core.CartSnapshot(
            lines = lines,
            customer = `in`.anylo.app.core.CartCustomer(b?.name.orEmpty(), b?.phone.orEmpty(), b?.gstin.orEmpty()),
            b2b = !b?.gstin.isNullOrBlank(),
            // Line and bill discounts come back as one flat discount on the whole bill.
            discountType = "flat", discountValue = r.totals.discountTotal.takeIf { BigDecimal(it).signum() > 0 }.orEmpty(),
            editingId = r.id, editingNumber = r.number,
        ),
    )
}
