package io.github.wanliyunyan.stock

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowInsets.Type
import android.view.WindowInsetsController
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.Toast
import android.window.OnBackInvokedDispatcher

private const val HOME = "https://wanliyunyan.github.io/stock/"
private fun Uri.isStockPage() = scheme == "https" && authority == "wanliyunyan.github.io" &&
    path?.startsWith("/stock/") == true

class MainActivity : Activity() {
    private lateinit var browser: WebView
    private lateinit var retry: Button
    private var destination = HOME

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
            WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        window.insetsController?.setSystemBarsAppearance(lightBars, lightBars)

        browser = WebView(this).apply {
            with(settings) {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                cacheMode = WebSettings.LOAD_NO_CACHE
            }
            webViewClient = StockClient()
        }
        retry = action("加载失败，检查网络后点此重试") { open(destination) }
        val bar = LinearLayout(this).apply {
            addView(action("股票池") { open(HOME) }, weight())
            addView(action("回购公告") { open("${HOME}buybacks/") }, weight())
            addView(action("刷新") {
                if (browser.isShown) browser.reload() else open(destination)
            }, weight())
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.WHITE)
            setOnApplyWindowInsetsListener { view, insets ->
                val safe = insets.getInsets(Type.systemBars() or Type.displayCutout() or Type.ime())
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
                insets
            }
            addView(browser, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
            addView(retry, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
            addView(bar)
        }
        setContentView(root)
        onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) {
            when {
                !browser.isShown -> finish()
                browser.canGoBack() -> browser.goBack()
                else -> finish()
            }
        }
        open(state?.getString("page")?.takeIf { Uri.parse(it).isStockPage() } ?: HOME)
    }

    private fun weight() = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)

    private fun action(label: String, run: () -> Unit) =
        Button(this, null, android.R.attr.borderlessButtonStyle).apply {
            text = label
            textSize = 16f
            setTextColor(0xff194dbe.toInt())
            setOnClickListener { run() }
        }

    private fun open(url: String) {
        destination = url
        retry.visibility = View.GONE
        browser.visibility = View.VISIBLE
        browser.loadUrl(url)
    }

    private inner class StockClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            if (!request.isForMainFrame || uri.isStockPage()) return false
            if (uri.scheme == "https" && request.hasGesture()) {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                } catch (_: ActivityNotFoundException) {
                    Toast.makeText(this@MainActivity, "找不到浏览器", Toast.LENGTH_SHORT).show()
                }
            }
            return true
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) =
            failed(request)

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) =
            failed(request)

        private fun failed(request: WebResourceRequest) {
            if (!request.isForMainFrame) return
            destination = request.url.takeIf { it.isStockPage() }?.toString() ?: HOME
            browser.visibility = View.GONE
            retry.visibility = View.VISIBLE
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("page", browser.url ?: destination)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        (browser.parent as? LinearLayout)?.removeView(browser)
        browser.destroy()
        super.onDestroy()
    }
}
