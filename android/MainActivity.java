package io.github.wanliyunyan.stock;

import android.app.Activity;
import android.content.Intent;
import android.content.ActivityNotFoundException;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.*;
import android.webkit.*;
import android.widget.*;

public final class MainActivity extends Activity {
    private static final String HOME = "https://wanliyunyan.github.io/stock/";
    private WebView web;
    private Button retry;
    private String destination = HOME;

    private boolean internal(Uri u) {
        return "https".equals(u.getScheme()) && "wanliyunyan.github.io".equals(u.getAuthority())
            && u.getPath() != null && u.getPath().startsWith("/stock/");
    }

    private void open(String url) {
        destination = url;
        retry.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
        web.loadUrl(url);
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);
        getWindow().setStatusBarColor(Color.WHITE);
        getWindow().setNavigationBarColor(Color.WHITE);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR |
                View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!request.isForMainFrame() || internal(uri)) return false;
                if ("https".equals(uri.getScheme()) && request.hasGesture()) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException e) {
                        Toast.makeText(MainActivity.this,"找不到浏览器",Toast.LENGTH_SHORT).show();
                    }
                }
                return true;
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) failed(request.getUrl());
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) failed(request.getUrl());
            }
            private void failed(Uri uri) {
                destination = internal(uri) ? uri.toString() : HOME;
                web.setVisibility(View.GONE);
                retry.setVisibility(View.VISIBLE);
            }
        });
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        retry = new Button(this);
        retry.setText("暂时无法加载，请检查网络后点此重试");
        retry.setOnClickListener(v -> open(destination));
        root.addView(retry, new LinearLayout.LayoutParams(-1, 0, 1));
        LinearLayout bar = new LinearLayout(this);
        for (String label : new String[]{"股票池","回购公告","刷新"}) {
            Button b = new Button(this, null, android.R.attr.borderlessButtonStyle);
            b.setText(label);
            b.setTextColor(0xff194dbe);
            b.setTextSize(16);
            b.setOnClickListener(v -> {
                if (label.equals("刷新")) {
                    if (web.isShown()) web.reload(); else open(destination);
                } else open(label.equals("股票池") ? HOME : HOME + "buybacks/");
            });
            bar.addView(b, new LinearLayout.LayoutParams(0,-2,1));
        }
        root.addView(bar);
        setContentView(root);
        if (android.os.Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::back);
        open(HOME);
    }

    private void back() {
        if (!web.isShown()) open(HOME);
        else if (web.canGoBack()) web.goBack();
        else finish();
    }
    @Override public void onBackPressed() { back(); }
    @Override protected void onDestroy() {
        ((ViewGroup) web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
