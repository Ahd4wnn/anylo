package `in`.anylo.app.print

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Typeface
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.MultiFormatWriter

/** One barcode sticker: what's printed, already resolved (barcode assigned by the server first). */
data class LabelData(val name: String, val variant: String?, val barcode: String, val price: String, val mrp: String?)

private fun isEan13(code: String) = code.length == 13 && code.all(Char::isDigit)

/** Black bars on white, exactly [w] x [h] px: EAN-13 when the code is one, otherwise Code 128. */
fun barcodeBitmap(code: String, w: Int, h: Int): Bitmap {
    val m = MultiFormatWriter().encode(code, if (isEan13(code)) BarcodeFormat.EAN_13 else BarcodeFormat.CODE_128, w, h, mapOf(EncodeHintType.MARGIN to 0))
    val px = IntArray(w * h) { if (m[it % w, it / w]) Color.BLACK else Color.WHITE }
    return Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888)
}

/**
 * All labels stacked in one strip for the receipt printer: name, barcode with its digits, price. A dashed line
 * between labels shows where to cut. Sized to the paper ([dots] = 384 for 58 mm, 576 for 80 mm).
 */
fun labelsBitmap(labels: List<LabelData>, dots: Int): Bitmap {
    val s = dots / 384f
    val labelH = (230 * s).toInt()
    val bmp = Bitmap.createBitmap(dots, labelH * labels.size, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp).apply { drawColor(Color.WHITE) }
    val bold = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK; typeface = Typeface.DEFAULT_BOLD; textSize = 24 * s }
    val small = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK; textSize = 20 * s; textAlign = Paint.Align.CENTER }
    val price = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK; typeface = Typeface.DEFAULT_BOLD; textSize = 34 * s }
    val mrpPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK; textSize = 20 * s }
    val cut = Paint().apply { color = Color.BLACK; strokeWidth = 2f; pathEffect = DashPathEffect(floatArrayOf(10f, 8f), 0f) }
    val pad = 12 * s
    labels.forEachIndexed { i, l ->
        val top = i * labelH.toFloat()
        val title = (l.name + (l.variant?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: "")).let { t ->
            // Shorten to the paper width rather than wrapping onto the bars.
            var x = t; while (x.length > 4 && bold.measureText(x) > dots - 2 * pad) x = x.dropLast(2); if (x != t) x.trimEnd() + "…" else x
        }
        c.drawText(title, pad, top + pad + 22 * s, bold)
        val bw = (dots - 2 * pad).toInt().coerceAtMost((300 * s).toInt())
        val bars = barcodeBitmap(l.barcode, bw, (90 * s).toInt())
        c.drawBitmap(bars, (dots - bw) / 2f, top + pad + 34 * s, null)
        bars.recycle()
        c.drawText(l.barcode, dots / 2f, top + pad + 146 * s, small)
        c.drawText("₹" + money(l.price), pad, top + labelH - pad - 10 * s, price)
        l.mrp?.takeIf { it != l.price }?.let { c.drawText("MRP ₹" + money(it), dots - pad - mrpPaint.measureText("MRP ₹" + money(it)), top + labelH - pad - 14 * s, mrpPaint) }
        if (i < labels.size - 1) c.drawLine(0f, top + labelH - 1, dots.toFloat(), top + labelH - 1, cut)
    }
    return bmp
}
