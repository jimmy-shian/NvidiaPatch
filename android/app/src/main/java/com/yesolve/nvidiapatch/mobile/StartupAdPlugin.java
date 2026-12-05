package com.yesolve.nvidiapatch.mobile;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import androidx.annotation.NonNull;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.ads.AdListener;
import com.google.android.gms.ads.AdLoader;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.nativead.NativeAd;
import com.google.android.gms.ads.nativead.NativeAdView;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 原生進階 (Native Advanced) 開場廣告。
 *
 * 網頁 SplashAd 先畫好自己的設計畫面，量出廣告槽的位置（css px = dp），
 * 再呼叫 showNativeAt 通知本 plugin；本 plugin 以 AdLoader 載入 NativeAd，
 * 在該位置上方放一顆原生 NativeAdView 卡片，讓「設計畫面」與
 * 「真正的 Google 廣告」合為同一層、同一個體驗（不再有第二層全螢幕蓋版）。
 */
@CapacitorPlugin(name = "StartupAd")
public class StartupAdPlugin extends Plugin {

    private static final String TAG = "StartupAd";
    private static final long LOAD_TIMEOUT_MS = 8000L;

    private FrameLayout overlayRoot;
    private View nativeAdView;
    private NativeAd currentAd;

    /**
     * 每次 showNativeAt／hideNative 遞增；用來作廢仍在載入中的請求，
     * 避免開場已關閉後才填入的廣告自行放上畫面。
     */
    private final AtomicInteger loadGeneration = new AtomicInteger(0);

    @PluginMethod
    public void showNativeAt(PluginCall call) {
        String adUnitId = call.getString("adUnitId", "").trim();
        double x = call.getDouble("x", 0d);
        double y = call.getDouble("y", 0d);
        double w = call.getDouble("width", 320d);
        boolean compact = call.getBoolean("compact", false);
        boolean visible = call.getBoolean("visible", true);
        Activity activity = getActivity();
        if (adUnitId.isEmpty() || activity == null || activity.isFinishing()) {
            resolveLoaded(call, false);
            return;
        }

        call.setKeepAlive(true);
        final int generation = loadGeneration.incrementAndGet();
        Handler handler = new Handler(Looper.getMainLooper());
        AtomicBoolean settled = new AtomicBoolean(false);
        Runnable timeout = () -> {
            if (settled.compareAndSet(false, true)) {
                resolveLoaded(call, false);
            }
        };
        handler.postDelayed(timeout, LOAD_TIMEOUT_MS);

        activity.runOnUiThread(() -> MobileAds.initialize(activity, status -> {
            if (settled.get() || generation != loadGeneration.get() || activity.isFinishing()) return;

            AdLoader loader = new AdLoader.Builder(activity, adUnitId)
                .forNativeAd(ad -> {
                    if (!settled.compareAndSet(false, true)) { ad.destroy(); return; }
                    handler.removeCallbacks(timeout);
                    if (generation != loadGeneration.get()) { ad.destroy(); resolveLoaded(call, false); return; }
                    if (activity.isFinishing()) { ad.destroy(); resolveLoaded(call, false); return; }
                    float widthDp = (float) Math.max(240f, w);
                    NativeAdView adView = NativeAdViewFactory.build(activity, ad, widthDp, compact);
                    float density = activity.getResources().getDisplayMetrics().density;
                    // 量出卡片實際高度（dp）回傳給 WebView，讓廣告槽預留同樣高度
                    adView.measure(
                        View.MeasureSpec.makeMeasureSpec(Math.round(widthDp * density), View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
                    int heightDp = Math.round(adView.getMeasuredHeight() / density);
                    Log.i(TAG, "NativeAd loaded: widthDp=" + widthDp + " heightDp=" + heightDp + " headline=" + ad.getHeadline());
                    boolean placed = attachOverlay(activity, ad, adView, (float) x, (float) y, widthDp, visible);
                    resolveLoaded(call, placed, placed ? heightDp : 0);
                })
                .withAdListener(new AdListener() {
                    @Override
                    public void onAdFailedToLoad(@NonNull LoadAdError error) {
                        Log.w(TAG, "NativeAd failed: code=" + error.getCode() + " domain=" + error.getDomain() + " msg=" + error.getMessage());
                        if (settled.compareAndSet(false, true)) {
                            handler.removeCallbacks(timeout);
                            resolveLoaded(call, false);
                        }
                    }
                })
                .build();
            loader.loadAd(new AdRequest.Builder().build());
        }));
    }

    @PluginMethod
    public void hideNative(PluginCall call) {
        // 作廢仍在載入中的請求：開場已關閉時，延遲填入的廣告不可再自行放上畫面。
        loadGeneration.incrementAndGet();
        Activity activity = getActivity();
        if (activity != null && !activity.isFinishing()) {
            activity.runOnUiThread(this::hideOverlayInternal);
        }
        call.resolve();
    }

    /**
     * 對話流內嵌廣告槽會隨串流成長與捲動移動：依最新位置重新對位原生廣告卡片。
     * visible=false 時暫時停播（INVISIBLE），保留已載入的廣告，捲回畫面再恢復。
     */
    @PluginMethod
    public void moveNativeAt(PluginCall call) {
        double x = call.getDouble("x", 0d);
        double y = call.getDouble("y", 0d);
        boolean visible = call.getBoolean("visible", true);
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.resolve();
            return;
        }
        float density = activity.getResources().getDisplayMetrics().density;
        final int leftMargin = Math.round((float) x * density);
        final int topMargin = Math.round((float) y * density);
        activity.runOnUiThread(() -> {
            View adView = nativeAdView;
            FrameLayout root = overlayRoot;
            if (root == null || adView == null) {
                call.resolve();
                return;
            }
            ViewGroup.LayoutParams lp = adView.getLayoutParams();
            if (lp instanceof FrameLayout.LayoutParams) {
                ((FrameLayout.LayoutParams) lp).leftMargin = leftMargin;
                ((FrameLayout.LayoutParams) lp).topMargin = topMargin;
                adView.setLayoutParams(lp);
            }
            root.setVisibility(visible ? View.VISIBLE : View.GONE);
            call.resolve();
        });
    }

    /** 舊 API：保留相容（開場已改為原生進階合一，此方法不再被呼叫）。 */
    @PluginMethod
    public void showAppOpen(PluginCall call) {
        resolveShown(call, false);
    }

    @Override
    protected void handleOnDestroy() {
        loadGeneration.incrementAndGet();
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(this::hideOverlayInternal);
        } else {
            hideOverlayInternal();
        }
        super.handleOnDestroy();
    }

    // ------------------------------------------------------------------ //

    private boolean attachOverlay(Activity activity, NativeAd ad, NativeAdView adView, float xDp, float yDp, float widthDp, boolean visible) {
        hideOverlayInternal();
        ViewGroup content = activity.findViewById(android.R.id.content);
        if (content == null || adView.getParent() != null) {
            ad.destroy();
            return false;
        }
        float density = activity.getResources().getDisplayMetrics().density;
        // 程式化建立的 view 沒有預設 LayoutParams，必須明確指定（含位置 margin）
        FrameLayout.LayoutParams adLp = new FrameLayout.LayoutParams(
            Math.round(widthDp * density), ViewGroup.LayoutParams.WRAP_CONTENT);
        adLp.leftMargin = Math.round(xDp * density);
        adLp.topMargin = Math.round(yDp * density);
        adView.setLayoutParams(adLp);

        FrameLayout root = new FrameLayout(activity);
        root.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(adView);
        root.setVisibility(visible ? View.VISIBLE : View.GONE);
        content.addView(root);

        overlayRoot = root;
        nativeAdView = adView;
        currentAd = ad;
        return true;
    }

    private void hideOverlayInternal() {
        if (currentAd != null) {
            NativeAd ad = currentAd;
            currentAd = null;
            try { ad.destroy(); } catch (Exception ignored) {}
        }
        nativeAdView = null;
        if (overlayRoot != null) {
            ViewGroup parent = (ViewGroup) overlayRoot.getParent();
            if (parent != null) parent.removeView(overlayRoot);
            overlayRoot = null;
        }
    }

    private void resolveLoaded(PluginCall call, boolean loaded) {
        resolveLoaded(call, loaded, 0);
    }

    private void resolveLoaded(PluginCall call, boolean loaded, int heightDp) {
        JSObject result = new JSObject();
        result.put("loaded", loaded);
        result.put("height", heightDp);
        call.resolve(result);
    }

    private void resolveShown(PluginCall call, boolean shown) {
        JSObject result = new JSObject();
        result.put("shown", shown);
        call.resolve(result);
    }
}
