package com.vinylla.tv.web

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 本地配置：服务端地址 / token / 默认音质。
 *
 * token 不允许进日志、不允许进 JS。这里用 Android Keystore 里的 AES/GCM 密钥加密后
 * 存普通 SharedPreferences，等价于 EncryptedSharedPreferences（本项目不引 security-crypto，
 * 那份库还是 alpha，且会带来 tink 依赖）。
 */
class ConfigStore(context: Context) {

    private val prefs = context.getSharedPreferences("vinylla_conf", Context.MODE_PRIVATE)

    private fun secretKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build()
        )
        return gen.generateKey()
    }

    private fun putEncrypted(key: String, value: String?) {
        if (value.isNullOrBlank()) {
            prefs.edit().remove(key).apply()
            return
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val enc = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        val blob = Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" +
            Base64.encodeToString(enc, Base64.NO_WRAP)
        prefs.edit().putString(key, blob).apply()
    }

    private fun getDecrypted(key: String): String? {
        val blob = prefs.getString(key, null) ?: return null
        return try {
            val parts = blob.split(":")
            if (parts.size != 2) return null
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE,
                secretKey(),
                GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP))
            )
            String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), Charsets.UTF_8)
        } catch (t: Throwable) {
            Log.w(TAG, "配置解密失败，按未配置处理")
            null
        }
    }

    /**
     * 服务端地址：先读用户保存的值；**没保存过** → 用 BuildConfig.DEFAULT_SERVER
     * （用户要求默认地址烧进客户端，首启即用，不再强制跳设置页）。
     * 用户**显式清空**（设置页/手机配对提交空值）→ 记 cleared 标记并返回 null（回兜底设置页），
     * 不再落回默认值；之后重新填入非空地址会清掉该标记。保存值永远优先于默认值。
     */
    var server: String?
        get() {
            val saved = getDecrypted(KEY_SERVER)
            if (!saved.isNullOrBlank()) return saved
            return if (prefs.getBoolean(KEY_SERVER_CLEARED, false)) null else BuildConfig.DEFAULT_SERVER
        }
        set(value) {
            val v = value?.trim()?.trimEnd('/')
            if (v.isNullOrBlank()) {
                prefs.edit().remove(KEY_SERVER).putBoolean(KEY_SERVER_CLEARED, true).apply()
            } else {
                prefs.edit().putBoolean(KEY_SERVER_CLEARED, false).apply()
                putEncrypted(KEY_SERVER, v)
            }
        }

    /** 当前是否在用内置默认地址（日志/诊断用，不含敏感信息） */
    val serverIsDefault: Boolean
        get() = getDecrypted(KEY_SERVER).isNullOrBlank() && !prefs.getBoolean(KEY_SERVER_CLEARED, false)

    var token: String?
        get() = getDecrypted(KEY_TOKEN)
        set(value) = putEncrypted(KEY_TOKEN, value?.trim())

    var quality: String
        get() = getDecrypted(KEY_QUALITY) ?: "320"
        set(value) = putEncrypted(KEY_QUALITY, value)

    /** 首启判定依据：没有服务端地址就是没配置过 */
    val configured: Boolean
        get() = !server.isNullOrBlank()

    companion object {
        private const val TAG = "VinyllaConf"
        private const val ALIAS = "vinylla_conf_key"
        private const val KEY_SERVER = "server"
        private const val KEY_SERVER_CLEARED = "server_cleared"
        private const val KEY_TOKEN = "token"
        private const val KEY_QUALITY = "quality"
    }
}
