package `in`.anylo.app.feature

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import `in`.anylo.app.AppState
import `in`.anylo.app.core.SupplierLedgerDto
import `in`.anylo.app.core.SupplierPage
import `in`.anylo.app.core.SupplierPayReq
import `in`.anylo.app.print.money
import `in`.anylo.app.ui.AnyloField
import `in`.anylo.app.ui.Anylo
import `in`.anylo.app.ui.ErrorBanner
import `in`.anylo.app.ui.PrimaryButton
import `in`.anylo.app.ui.SecondaryButton
import androidx.compose.foundation.layout.fillMaxWidth
import kotlinx.coroutines.launch
import java.math.BigDecimal

private fun rs(v: String) = "₹" + money(v)

/** Who we buy from and what we still owe them; pay a supplier later in cash, UPI or both. */
@Composable
fun SuppliersScreen(app: AppState, onBack: () -> Unit) {
    var page by remember { mutableStateOf<SupplierPage?>(null) }
    var openId by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(openId) { if (openId == null) runCatching { page = app.session.buying.suppliers() } }
    openId?.let { SupplierScreen(app, it) { openId = null }; return }
    Screen("Suppliers", onBack) {
        page?.let { Text("You owe suppliers ${rs(it.payable)} in all", color = Anylo.colors.text2, fontWeight = FontWeight.Medium) }
        page?.items?.forEach { s ->
            val owe = BigDecimal(s.balance)
            RowItem(s.name, s.phone, if (owe.signum() > 0) "You owe ${rs(s.balance)}" else "Settled") { openId = s.id }
        }
        if (page?.items?.isEmpty() == true) Text("Suppliers appear here when you add one in a new purchase.", color = Anylo.colors.text2)
    }
}

@Composable
private fun SupplierScreen(app: AppState, id: String, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var led by remember { mutableStateOf<SupplierLedgerDto?>(null) }
    var paying by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    suspend fun load() { runCatching { led = app.session.buying.supplierLedger(id) }.onFailure { error = app.session.messageOf(it) } }
    LaunchedEffect(id) { load() }
    val l = led ?: return Screen("Supplier", onBack) { ErrorBanner(error); Text("Loading…", color = Anylo.colors.text2) }
    val owe = BigDecimal(l.balance)
    Screen(l.supplier.name, onBack) {
        ErrorBanner(error)
        Text(if (owe.signum() > 0) "You owe ${rs(l.balance)}" else "Nothing owed", fontWeight = FontWeight.Bold, color = if (owe.signum() > 0) Anylo.colors.warning else Anylo.colors.success)
        if (owe.signum() > 0) PrimaryButton("Pay ${l.supplier.name}", { paying = true })
        if (app.can("purchase.manage")) SecondaryButton("Edit supplier", { editing = true }, Modifier.fillMaxWidth())
        l.entries.asReversed().forEach { e ->
            val isPay = e.kind == "payment"
            RowItem(if (isPay) "Paid · ${e.ref ?: ""}" else "Bill ${e.ref ?: ""}", e.at?.take(10), (if (isPay) "−" else "+") + rs(if (isPay) e.paid else e.added))
        }
    }
    if (editing) EditDialog(app, "Edit supplier", listOf(
        EditField("name", "Name", l.supplier.name), EditField("phone", "Mobile", l.supplier.phone, androidx.compose.ui.text.input.KeyboardType.Phone),
        EditField("gstin", "GSTIN (optional)", l.supplier.gstin),
    ), onClose = { editing = false; scope.launch { load() } }) { v ->
        app.session.buying.editSupplier(id, `in`.anylo.app.core.SupplierEditReq(v["name"].orEmpty().trim(), v["phone"]?.ifBlank { null }, v["gstin"]?.trim()?.uppercase()?.ifBlank { null }))
    }
    if (paying) {
        var cash by remember { mutableStateOf("") }
        var upi by remember { mutableStateOf("") }
        val total = (cash.toBigDecimalOrNull() ?: BigDecimal.ZERO) + (upi.toBigDecimalOrNull() ?: BigDecimal.ZERO)
        AlertDialog(onDismissRequest = { paying = false }, title = { Text("Pay ${l.supplier.name}") },
            dismissButton = { TextButton(onClick = { paying = false }) { Text("Cancel") } },
            confirmButton = {
                TextButton(enabled = total.signum() > 0 && total <= owe, onClick = {
                    scope.launch {
                        // One payment per method, so the cash drawer and UPI each show their part.
                        runCatching {
                            cash.toBigDecimalOrNull()?.takeIf { it.signum() > 0 }?.let { app.session.buying.paySupplier(id, SupplierPayReq(it.toPlainString(), "cash")) }
                            upi.toBigDecimalOrNull()?.takeIf { it.signum() > 0 }?.let { app.session.buying.paySupplier(id, SupplierPayReq(it.toPlainString(), "upi")) }
                        }.onFailure { error = app.session.messageOf(it) }
                        paying = false; load()
                    }
                }) { Text("Pay ${rs(total.toPlainString())}") }
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Still owed: ${rs(l.balance)}", color = Anylo.colors.text2)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AnyloField("Cash ₹", cash, { cash = it }, Modifier.weight(1f), keyboard = KeyboardType.Decimal)
                        AnyloField("UPI ₹", upi, { upi = it }, Modifier.weight(1f), keyboard = KeyboardType.Decimal)
                    }
                    TextButton(onClick = { cash = l.balance; upi = "" }) { Text("Pay all in cash") }
                    if (total > owe) Text("That's more than you owe.", color = Anylo.colors.danger)
                }
            })
    }
}
