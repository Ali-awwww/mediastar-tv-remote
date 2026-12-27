import { requireOptionalNativeModule } from "expo";
import { useRef } from "react";
import { Platform, View } from "react-native";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";

// Loaded only where the native side exists, so an older build never closes on this screen.
const Camera = requireOptionalNativeModule("ExpoCamera") ? require("expo-camera") : null;

/** Scans the QR the screen shows; the code inside pairs without typing. */
export function ScanCode({ onScan }: { onScan: (raw: string) => void }) {
  const done = useRef(false);
  const [permission, requestPermission] = Camera?.useCameraPermissions?.() ?? [null, async () => {}];

  if (Platform.OS === "web" || !Camera) {
    return (
      <Text className="text-[15px] leading-6 text-muted-foreground">
        المسح يعمل من التطبيق المثبّت على الهاتف. أو امسح رمز الشاشة بكاميرا الهاتف نفسها فيفتح الرابط التطبيق.
      </Text>
    );
  }
  if (!permission?.granted) {
    return (
      <View className="gap-item">
        <Text className="text-[15px] leading-6 text-muted-foreground">
          نحتاج إذن الكاميرا لمسح رمز الشاشة فقط.
        </Text>
        <Button variant="tinted" className="min-h-[52px]" onPress={() => void requestPermission()}>
          السماح بالكاميرا
        </Button>
      </View>
    );
  }
  const { CameraView } = Camera;
  return (
    <View className="overflow-hidden rounded-card" style={{ aspectRatio: 1 }}>
      <CameraView
        style={{ flex: 1 }}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        onBarcodeScanned={({ data }: { data: string }) => {
          if (done.current) return;
          done.current = true;
          onScan(data);
        }}
      />
    </View>
  );
}
