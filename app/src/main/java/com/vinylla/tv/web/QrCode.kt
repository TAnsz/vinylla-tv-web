package com.vinylla.tv.web

import android.graphics.Bitmap
import android.graphics.Color
import android.util.Base64
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import java.io.ByteArrayOutputStream

/**
 * 手机配对二维码：把 http://<电视IP>:<端口> 编成 PNG dataURL，
 * 页面直接塞进 <img src>，不需要联网取图。
 */
object QrCode {

    fun pngDataUrl(text: String, size: Int = 360): String {
        val hints = mapOf(
            EncodeHintType.MARGIN to 1,
            EncodeHintType.CHARACTER_SET to "UTF-8"
        )
        val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size, hints)
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val black = Color.BLACK
        val white = Color.WHITE
        val pixels = IntArray(size * size)
        for (x in 0 until size) {
            for (y in 0 until size) {
                pixels[y * size + x] = if (matrix.get(x, y)) black else white
            }
        }
        // 一次性写入，避免逐点 setPixel 的 JNI 开销（电视上差好几秒）
        bmp.setPixels(pixels, 0, size, 0, 0, size, size)
        val bos = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.PNG, 100, bos)
        bmp.recycle()
        return "data:image/png;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP)
    }
}
