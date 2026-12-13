package com.nanisuru.app;

import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final int APP_BACKGROUND_COLOR = Color.parseColor("#FAF8F5");

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ApkUpdaterPlugin.class);
        super.onCreate(savedInstanceState);

        // Replace launch splash window background with solid app color so IME resize never reveals Capacitor logo.
        getWindow().setBackgroundDrawable(new ColorDrawable(APP_BACKGROUND_COLOR));
        View decorView = getWindow().getDecorView();
        decorView.setBackgroundColor(APP_BACKGROUND_COLOR);
        decorView.setPadding(0, 0, 0, 0);

        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().setBackgroundColor(APP_BACKGROUND_COLOR);
        }

        EdgeToEdge.enable(
            this,
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        );

        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(APP_BACKGROUND_COLOR);
            View rootView = (contentView instanceof ViewGroup && ((ViewGroup) contentView).getChildCount() > 0)
                ? ((ViewGroup) contentView).getChildAt(0)
                : contentView;
            rootView.setBackgroundColor(APP_BACKGROUND_COLOR);

            // Apply systemBars + IME insets exactly once on rootView (Capacitor SystemBars insetsHandling is disabled)
            // and return CONSUMED so child views / WebView do not double-shrink for the keyboard.
            ViewCompat.setOnApplyWindowInsetsListener(rootView, (view, windowInsets) -> {
                Insets systemBars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets imeInsets = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                int bottomInset = Math.max(systemBars.bottom, imeInsets.bottom);

                view.setPadding(systemBars.left, systemBars.top, systemBars.right, bottomInset);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(rootView);
        }
    }
}
