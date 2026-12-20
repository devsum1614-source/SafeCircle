package com.safecircle.sos;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.telephony.SmsManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends AppCompatActivity {
    private static final String APP_URL = "https://safecircle-app-production.up.railway.app";
    private static final int PERM_REQ_CODE = 1001;
    private WebView webView;

    private static final String[] REQUIRED_PERMS = new String[]{
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.CALL_PHONE,
            Manifest.permission.SEND_SMS,
            Manifest.permission.RECORD_AUDIO
    };

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        requestAllPermissionsIfNeeded();

        webView = new WebView(this);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new AndroidSOSBridge(), "AndroidSOS");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if ("tel".equals(scheme) || "sms".equals(scheme) || "mailto".equals(scheme)
                        || "whatsapp".equals(scheme)
                        || (uri.getHost() != null && (uri.getHost().contains("wa.me") || uri.getHost().contains("maps.google")))) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {}
                    return true;
                }
                return false;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                callback.invoke(origin, true, false);
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> request.grant(request.getResources()));
            }
        });

        webView.loadUrl(APP_URL);
    }

    private void requestAllPermissionsIfNeeded() {
        List<String> missing = new ArrayList<>();
        for (String p : REQUIRED_PERMS) {
            if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                missing.add(p);
            }
        }
        if (!missing.isEmpty()) {
            ActivityCompat.requestPermissions(this, missing.toArray(new String[0]), PERM_REQ_CODE);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    public class AndroidSOSBridge {
        @JavascriptInterface
        public void sendSmsAndCall(String phonesJson, String primaryPhone, String message) {
            runOnUiThread(() -> {
                int sentCount = 0;
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.SEND_SMS)
                        == PackageManager.PERMISSION_GRANTED) {
                    try {
                        JSONArray arr = new JSONArray(phonesJson);
                        SmsManager smsManager = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                                ? getSystemService(SmsManager.class)
                                : SmsManager.getDefault();
                        for (int i = 0; i < arr.length(); i++) {
                            String phone = arr.optString(i, "").trim();
                            if (!phone.isEmpty() && smsManager != null) {
                                ArrayList<String> parts = smsManager.divideMessage(message);
                                smsManager.sendMultipartTextMessage(phone, null, parts, null, null);
                                sentCount++;
                            }
                        }
                    } catch (Exception e) {
                        Toast.makeText(MainActivity.this, "SMS error: " + e.getMessage(), Toast.LENGTH_LONG).show();
                    }
                } else {
                    requestAllPermissionsIfNeeded();
                }

                if (sentCount > 0) {
                    Toast.makeText(MainActivity.this, "SOS location SMS sent to " + sentCount + " contact(s)!", Toast.LENGTH_LONG).show();
                }

                if (primaryPhone != null && !primaryPhone.trim().isEmpty()) {
                    Uri callUri = Uri.parse("tel:" + Uri.encode(primaryPhone.trim()));
                    if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CALL_PHONE)
                            == PackageManager.PERMISSION_GRANTED) {
                        Intent callIntent = new Intent(Intent.ACTION_CALL, callUri);
                        startActivity(callIntent);
                    } else {
                        Intent dialIntent = new Intent(Intent.ACTION_DIAL, callUri);
                        startActivity(dialIntent);
                    }
                }
            });
        }
    }
}
