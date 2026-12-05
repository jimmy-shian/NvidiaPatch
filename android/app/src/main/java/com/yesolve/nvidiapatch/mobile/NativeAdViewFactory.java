package com.yesolve.nvidiapatch.mobile;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.google.android.gms.ads.MediaContent;
import com.google.android.gms.ads.nativead.MediaView;
import com.google.android.gms.ads.nativead.NativeAd;
import com.google.android.gms.ads.nativead.NativeAdView;

/**
 * Programmatic factory for dark-themed AdMob Native Advanced ad cards.
 * Registers all required asset views prior to binding the NativeAd instance.
 */
final class NativeAdViewFactory {

    private NativeAdViewFactory() {}

    /**
     * 程式化建立 NativeAdView 卡片（深色面板，貼合 6 個 App 的深色調性）。
     * 必須先註冊 asset views 再 setNativeAd，Google 才會記錄曝光與點擊。
     * compact=true 為對話流內嵌版：縮小媒體區與內文行數，降低佔位高度。
     */
    static NativeAdView build(Activity activity, NativeAd ad, float widthDp, boolean compact) {
        float density = activity.getResources().getDisplayMetrics().density;
        int pad = dp(density, compact ? 10 : 12);

        LinearLayout card = new LinearLayout(activity);
        card.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#111827"));
        bg.setCornerRadius(dp(density, 14));
        card.setBackground(bg);
        card.setPadding(pad, pad, pad, pad);

        // 「廣告」標示列（Google 原生廣告政策：必須讓使用者明確辨識）+
        // advertiser（登錄為 AdChoice 區域外的次要資訊，不註冊亦可）
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setLayoutParams(new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        TextView badge = new TextView(activity);
        badge.setText("廣告");
        badge.setTextColor(Color.WHITE);
        badge.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 10);
        badge.setTypeface(Typeface.DEFAULT_BOLD);
        GradientDrawable badgeBg = new GradientDrawable();
        badgeBg.setColor(Color.parseColor("#374151"));
        badgeBg.setCornerRadius(dp(density, 4));
        badge.setBackground(badgeBg);
        badge.setPadding(dp(density, 6), dp(density, 2), dp(density, 6), dp(density, 2));
        badge.setLayoutParams(new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        row.addView(badge);

        TextView advertiserView = null;
        if (!TextUtils.isEmpty(ad.getAdvertiser())) {
            TextView advertiser = new TextView(activity);
            advertiser.setText(ad.getAdvertiser());
            advertiser.setTextColor(Color.parseColor("#9CA3AF"));
            advertiser.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 11);
            advertiser.setMaxLines(1);
            advertiser.setEllipsize(TextUtils.TruncateAt.END);
            LinearLayout.LayoutParams advLp = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
            advLp.leftMargin = dp(density, 8);
            advertiser.setLayoutParams(advLp);
            row.addView(advertiser);
            advertiserView = advertiser;
        }
        card.addView(row);

        // 媒體視覺：嚴格遵循 Google AdMob Native Advanced 規範 (MediaView 最小尺寸須 >= 120dp x 120dp)
        MediaView mediaView = null;
        TextView headlineView = null;
        TextView bodyView = null;
        MediaContent mediaContent = ad.getMediaContent();
        if (mediaContent != null) {
            float inner = widthDp - (compact ? 20f : 24f);
            float ratio = mediaContent.getAspectRatio() > 0f ? mediaContent.getAspectRatio() : 1.77f;
            int minHeight = dp(density, compact ? 132 : 140);
            int maxHeight = dp(density, compact ? 176 : 220);
            int idealHeight = dp(density, Math.round(inner / ratio));
            int mediaHeight = Math.max(minHeight, Math.min(maxHeight, idealHeight));
            mediaView = new MediaView(activity);
            LinearLayout.LayoutParams mediaLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, mediaHeight);
            mediaLp.topMargin = dp(density, 10);
            mediaView.setLayoutParams(mediaLp);
            card.addView(mediaView);
        }

        if (!TextUtils.isEmpty(ad.getHeadline())) {
            headlineView = new TextView(activity);
            headlineView.setText(ad.getHeadline());
            headlineView.setTextColor(Color.WHITE);
            headlineView.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 15);
            headlineView.setTypeface(Typeface.DEFAULT_BOLD);
            headlineView.setMaxLines(2);
            headlineView.setEllipsize(TextUtils.TruncateAt.END);
            LinearLayout.LayoutParams hLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            hLp.topMargin = dp(density, 10);
            headlineView.setLayoutParams(hLp);
            card.addView(headlineView);
        }

        if (!TextUtils.isEmpty(ad.getBody())) {
            bodyView = new TextView(activity);
            bodyView.setText(ad.getBody());
            bodyView.setTextColor(Color.parseColor("#D1D5DB"));
            bodyView.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 12);
            bodyView.setMaxLines(compact ? 2 : 3);
            bodyView.setEllipsize(TextUtils.TruncateAt.END);
            bodyView.setLineSpacing(dp(density, 2), 1f);
            LinearLayout.LayoutParams bLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            bLp.topMargin = dp(density, 6);
            bodyView.setLayoutParams(bLp);
            card.addView(bodyView);
        }

        TextView starsView = null;
        if (ad.getStarRating() != null && ad.getStarRating() > 0) {
            TextView stars = new TextView(activity);
            stars.setText("★ " + ad.getStarRating());
            stars.setTextColor(Color.parseColor("#FBBF24"));
            stars.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 12);
            LinearLayout.LayoutParams sLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            sLp.topMargin = dp(density, 6);
            stars.setLayoutParams(sLp);
            card.addView(stars);
            starsView = stars;
        }

        Button cta = new Button(activity);
        cta.setText(TextUtils.isEmpty(ad.getCallToAction()) ? "瞭解更多" : ad.getCallToAction());
        cta.setTextColor(Color.WHITE);
        cta.setAllCaps(false);
        cta.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 13);
        cta.setTypeface(Typeface.DEFAULT_BOLD);
        cta.setStateListAnimator(null);
        GradientDrawable ctaBg = new GradientDrawable();
        ctaBg.setColor(Color.parseColor("#2563EB"));
        ctaBg.setCornerRadius(dp(density, 10));
        cta.setBackground(ctaBg);
        LinearLayout.LayoutParams ctaLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(density, compact ? 38 : 42));
        ctaLp.topMargin = dp(density, 12);
        cta.setLayoutParams(ctaLp);
        card.addView(cta);

        NativeAdView adView = new NativeAdView(activity);
        adView.setLayoutParams(new FrameLayout.LayoutParams(
            Math.round(widthDp * density), FrameLayout.LayoutParams.WRAP_CONTENT));
        card.setLayoutParams(new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));
        adView.addView(card);

        // 註冊資產 views（曝光/點擊歸因必需），順序：先註冊後 setNativeAd
        if (mediaView != null) adView.setMediaView(mediaView);
        if (headlineView != null) adView.setHeadlineView(headlineView);
        if (bodyView != null) adView.setBodyView(bodyView);
        if (advertiserView != null) adView.setAdvertiserView(advertiserView);
        if (starsView != null) adView.setStarRatingView(starsView);
        adView.setCallToActionView(cta);
        adView.setNativeAd(ad);
        return adView;
    }

    private static int dp(float density, int value) {
        return Math.round(value * density);
    }
}
