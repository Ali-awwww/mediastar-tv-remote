import { useState } from "react";
import { Linking, Share, View } from "react-native";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";

import { QrCode } from "./QrCode";

export const SHOWCASE_URL = "https://apps-showcase.pages.dev";

/** How the same APK gets onto the screen, so it can show its connection code there. */
export function SendToTv() {
  const [note, setNote] = useState("");
  const share = async () => {
    try {
      await Share.share({
        message: `ثبّت «ريموت ميديا ستار» على الشاشة من هنا، ثم افتحه واختر «شاشة» ليظهر رمز الاتصال: ${SHOWCASE_URL}`,
        url: SHOWCASE_URL,
      });
    } catch {
      setNote(`انسخ هذا الرابط وافتحه على الشاشة: ${SHOWCASE_URL}`);
    }
  };
  return (
    <View className="gap-item rounded-card bg-card p-inset">
      <Text className="font-heading text-[18px] leading-7">أرسل التطبيق نفسه إلى الشاشة</Text>
      <Text className="text-[15px] leading-6 text-muted-foreground">
        إذا لم تقبل شاشتك التحكم مباشرة، ثبّت هذا التطبيق عليها هي أيضًا. عند فتحه هناك اختر «شاشة»،
        فيظهر رمز اتصال كبير. اكتبه هنا مرة واحدة، وبعدها تظهر الشاشة وتتصل وحدها.
      </Text>
      <View className="items-center gap-stack py-item">
        <QrCode value={SHOWCASE_URL} size={170} />
        <Text className="text-[13px] leading-5 text-muted-foreground">
          امسح الرمز بكاميرا الشاشة أو الهاتف لفتح صفحة التطبيقات، أو افتح الرابط على الشاشة:
        </Text>
        <Text selectable className="text-[15px] text-primary" style={{ direction: "ltr" }}>
          {SHOWCASE_URL}
        </Text>
      </View>
      <Button variant="tinted" className="min-h-[52px]" onPress={share}>
        مشاركة رابط التثبيت
      </Button>
      <Button variant="ghost" className="min-h-[52px]" onPress={() => void Linking.openURL(SHOWCASE_URL)}>
        فتح صفحة التطبيقات
      </Button>
      {note ? <Text className="text-[14px] leading-6 text-muted-foreground">{note}</Text> : null}
    </View>
  );
}
