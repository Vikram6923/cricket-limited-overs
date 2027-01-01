package app.limitedovers.cricket;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Map;

/** The game's pages in a WebView, all from the app's own files. The game is in webui/ and rust/, not here. */
public final class MainActivity extends Activity {
    private static final long SOON = 30_000;        // a page that dies again within this (ms) is not opened by itself

    private FrameLayout root;
    private WebView web;
    private View full;                              // the 3D view, while it fills the screen
    private WebChromeClient.CustomViewCallback fullDone;
    private long died = -SOON;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackgroundResource(R.color.ground);
        root.setOnApplyWindowInsetsListener((v, insets) -> clearOfBars(insets));
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        open();
    }

    private void open() {
        root.removeAllViews();
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.ground));
        WebSettings s = web.getSettings();
        if (Site.chrome(s.getUserAgentString()) < Site.CHROME) {
            web.destroy();
            web = null;
            say(R.string.old_webview);
            return;
        }
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Screen());
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        web.loadUrl(Site.START);
    }

    /** A message and a button in the place of the pages. */
    private void say(int text) {
        int pad = Math.round(24 * getResources().getDisplayMetrics().density);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(pad, pad, pad, pad);
        TextView words = new TextView(this);
        words.setText(text);
        words.setTextSize(17);
        words.setGravity(Gravity.CENTER);
        words.setPadding(0, 0, 0, pad);
        Button again = new Button(this);
        again.setText(R.string.again);
        again.setOnClickListener(v -> open());
        box.addView(words);
        box.addView(again, new LinearLayout.LayoutParams(-2, -2));
        root.removeAllViews();
        root.addView(box, new FrameLayout.LayoutParams(-1, -1));
    }

    /** Android draws an app under its bars and the camera: keep the pages clear of them, and of the keyboard. */
    private WindowInsets clearOfBars(WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= 30) {
            Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            root.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsets.CONSUMED;
        }
        root.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
        return insets.consumeSystemWindowInsets();
    }

    // ------------------------------------------------------------------ Back

    /** Out of full screen, else a step back in the pages (appBack in webui/offline/page.js), else out of the app. */
    private void back() {
        if (full != null) leaveFull();
        else if (web == null) finish();
        else web.evaluateJavascript("!!(window.appBack && appBack())", done -> {
            if (!"true".equals(done)) moveTaskToBack(true);         // a match goes on where it was
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {           // before Android 13
        back();
    }

    // ------------------------------------------------------------------ full screen

    @SuppressWarnings("deprecation")
    private void showBars(boolean on) {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            if (on) c.show(WindowInsets.Type.systemBars());
            else c.hide(WindowInsets.Type.systemBars());
            return;
        }
        getWindow().getDecorView().setSystemUiVisibility(on ? View.SYSTEM_UI_FLAG_VISIBLE
                : View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    private void leaveFull() {
        if (full == null) return;
        root.removeView(full);
        full = null;
        if (web != null) web.setVisibility(View.VISIBLE);
        showBars(true);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        fullDone.onCustomViewHidden();
    }

    /** What a page asks of the browser around it: full screen, and its questions (stop the match? a name for the run). */
    private final class Screen extends WebChromeClient {
        @Override
        public void onShowCustomView(View view, CustomViewCallback done) {
            if (full != null) {
                done.onCustomViewHidden();
                return;
            }
            full = view;
            fullDone = done;
            root.addView(view, new FrameLayout.LayoutParams(-1, -1));
            web.setVisibility(View.INVISIBLE);
            showBars(false);
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);     // a page cannot in a WebView
        }

        @Override
        public void onHideCustomView() {
            leaveFull();
        }

        private AlertDialog.Builder ask(String text, JsResult answer) {
            return new AlertDialog.Builder(MainActivity.this).setMessage(text).setOnCancelListener(d -> answer.cancel());
        }

        @Override
        public boolean onJsAlert(WebView v, String url, String text, JsResult answer) {
            ask(text, answer).setPositiveButton(android.R.string.ok, (d, w) -> answer.confirm()).show();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView v, String url, String text, JsResult answer) {
            ask(text, answer).setPositiveButton(android.R.string.ok, (d, w) -> answer.confirm())
                    .setNegativeButton(android.R.string.cancel, (d, w) -> answer.cancel()).show();
            return true;
        }

        @Override
        public boolean onJsPrompt(WebView v, String url, String text, String first, JsPromptResult answer) {
            EditText box = new EditText(MainActivity.this);
            box.setSingleLine();
            box.setText(first);
            ask(text, answer).setView(box)
                    .setPositiveButton(android.R.string.ok, (d, w) -> answer.confirm(box.getText().toString()))
                    .setNegativeButton(android.R.string.cancel, (d, w) -> answer.cancel()).show();
            return true;
        }
    }

    // ------------------------------------------------------------------ the pages' files

    private final class Pages extends WebViewClient {
        /** Every request, the engine's worker's too (not on the main thread). */
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            String asset = Site.HOST.equals(url.getHost()) ? Site.asset(url.getPath()) : null;
            if (asset != null) {
                try {
                    String type = Site.type(asset);
                    return new WebResourceResponse(type, Site.isText(type) ? "utf-8" : null, 200, "OK",
                            Map.of("Cache-Control", "no-store"), getAssets().open(asset));
                } catch (IOException e) {
                    // no such file
                }
            }
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Map.of(), new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (Site.HOST.equals(url.getHost())) return false;
            // a tapped link (the credits, the privacy contact) opens in the phone's browser or mail app, never in the game
            if (request.hasGesture() && ("https".equals(url.getScheme()) || "http".equals(url.getScheme()) || "mailto".equals(url.getScheme()))) {
                try {
                    startActivity(new Intent("mailto".equals(url.getScheme()) ? Intent.ACTION_SENDTO : Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, R.string.no_browser, Toast.LENGTH_SHORT).show();
                }
            }
            return true;
        }

        /** Android ended the page's process (memory, or a crash): the app must not end with it. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view != web) return true;
            leaveFull();
            root.removeAllViews();
            web.destroy();
            web = null;
            long now = SystemClock.elapsedRealtime();
            boolean again = now - died < SOON;
            died = now;
            if (again) say(R.string.stopped);
            else open();
            return true;
        }
    }

    // ------------------------------------------------------------------ in and out of sight

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
