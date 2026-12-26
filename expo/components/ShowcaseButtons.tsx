import Constants from "expo-constants";
import { useState } from "react";
import { Linking, View } from "react-native";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";

const SHOWCASE = "https://apps-showcase.pages.dev";
const APP_REPO = "mediastar-tv-remote";

function newer(a: string, b: string) {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

export function ShowcaseButtons() {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = Constants.expoConfig?.version ?? "1.0.0";

  const check = async () => {
    setBusy(true); setNote(null);
    try {
      const res = await fetch(`${SHOWCASE}/api/latest`);
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      const apps = data.apps ?? data;
      const mine = Array.isArray(apps) ? apps.find((a: any) => a.repo === APP_REPO) : apps[APP_REPO];
      const latest = mine?.tag ?? mine?.version;
      if (!latest) setNote("لم يظهر إصدار في المعرض بعد.");
      else if (newer(String(latest).replace(/^v/, ""), current)) setNote(`يوجد تحديث جديد ${latest}. افتح المعرض للتنزيل.`);
      else setNote(`أنت على أحدث إصدار ${current}.`);
    } catch {
      setNote("تعذّر فحص التحديث. تحقق من الاتصال وحاول مجدداً.");
    } finally { setBusy(false); }
  };

  return (
    <View className="gap-item">
      <Text className="text-[15px] text-muted-foreground">التحديثات</Text>
      <Button variant="tinted" className="min-h-[52px]" onPress={check} disabled={busy}>
        {busy ? "جارٍ الفحص…" : "فحص التحديثات"}
      </Button>
      {note ? <Text accessibilityLiveRegion="polite" className="text-[15px] leading-6">{note}</Text> : null}
      <Button variant="tinted" className="min-h-[52px]" onPress={() => void Linking.openURL(SHOWCASE)}>
        تطبيقاتنا
      </Button>
    </View>
  );
}
