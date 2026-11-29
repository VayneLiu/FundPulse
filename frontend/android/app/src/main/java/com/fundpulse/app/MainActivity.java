package com.fundpulse.app;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // 默认以浅色双栏启动，彻底消除 HyperOS / Android 启动瞬间的黑条闪烁
        applySystemBars("#F5F6F8", "#FFFFFF", true);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new NativeSystemBarBridge(), "FundPulseNative");
        }
    }

    private void applySystemBars(String statusHex, String navHex, boolean isLight) {
        runOnUiThread(() -> {
            Window window = getWindow();
            if (window == null) {
                return;
            }
            WindowCompat.setDecorFitsSystemWindows(window, true);
            try {
                window.setStatusBarColor(Color.parseColor(statusHex));
                window.setNavigationBarColor(Color.parseColor(navHex));
            } catch (IllegalArgumentException ignored) {
                // 忽略异常色值
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                // 关闭系统对浅色底部手势栏强制叠加的半透明灰黑保护蒙版
                window.setNavigationBarContrastEnforced(false);
            }
            View decorView = window.getDecorView();
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
            if (controller != null) {
                controller.setAppearanceLightStatusBars(isLight);
                controller.setAppearanceLightNavigationBars(isLight);
            }
        });
    }

    private final class NativeSystemBarBridge {
        @JavascriptInterface
        public void setSystemBars(String statusColor, String navColor, boolean isLight) {
            applySystemBars(statusColor, navColor, isLight);
        }
    }
}
