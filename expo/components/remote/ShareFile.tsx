import { useRef, useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import type { Tv } from "@/lib/tv/controller";
import { canShareFiles, pickFiles, sendFile } from "@/lib/tv/device";
import { formatBytes, percent } from "@/lib/tv/share";

type Sending = { name: string; size: number; received: number; index: number; count: number };

/**
 * Sharing inside the remote: pick files on the phone, they travel straight to the paired
 * screen on the home network. Progress is the screen's confirmed bytes, cancel keeps the
 * part on the screen so sending the same file again resumes.
 */
export function ShareFile({ tv }: { tv: Tv }) {
  const [sending, setSending] = useState<Sending | null>(null);
  const [note, setNote] = useState("");
  const cancelled = useRef(false);

  if (!canShareFiles) return null;

  const start = async () => {
    cancelled.current = false;
    setNote("");
    let files;
    try {
      files = await pickFiles();
    } catch {
      return setNote("تعذّر فتح منتقي الملفات. حاول مجدداً.");
    }
    if (!files.length) return;
    for (const [index, file] of files.entries()) {
      if (cancelled.current) break;
      setSending({ name: file.name, size: file.size, received: 0, index: index + 1, count: files.length });
      try {
        const saved = await sendFile(
          tv,
          file,
          (received) =>
            setSending({ name: file.name, size: file.size, received, index: index + 1, count: files.length }),
          () => cancelled.current,
        );
        setNote(`وصل «${saved}» إلى الشاشة وحُفظ فيها.`);
      } catch {
        setNote(
          cancelled.current
            ? "أُلغي الإرسال. الجزء الذي وصل محفوظ على الشاشة، وإعادة إرسال الملف نفسه تكمل من حيث توقفت."
            : "لم يكتمل الإرسال. تأكد أن الشاشة مفتوحة على التطبيق وأن VPN لا يحجب الشبكة المحلية، ثم أعد إرسال الملف نفسه ليكمل من حيث توقف.",
        );
        break;
      }
    }
    setSending(null);
  };

  return (
    <View className="gap-stack rounded-card bg-card p-inset">
      <Text className="font-heading text-[17px]">مشاركة ملف مع الشاشة</Text>
      <Text className="text-[13px] leading-5 text-muted-foreground">
        تطبيق أو صورة أو فيديو أو أي ملف، ينتقل مباشرة إلى شاشتك المقترنة داخل شبكة البيت بلا إنترنت.
        أبقِ التطبيق مفتوحاً أثناء النقل، وVPN قد يحجب النقل المحلي.
      </Text>
      {sending ? (
        <View className="gap-stack">
          <Text accessibilityLiveRegion="polite" className="text-[15px] leading-6">
            {sending.count > 1 ? `${sending.index} من ${sending.count} · ` : ""}
            {sending.name} — {percent(sending.received, sending.size)}٪ ({formatBytes(sending.received)} من{" "}
            {formatBytes(sending.size)})
          </Text>
          <View className="h-2 overflow-hidden rounded-full bg-secondary" style={{ direction: "ltr" }}>
            <View
              className="h-full bg-primary"
              style={{ width: `${percent(sending.received, sending.size)}%` }}
            />
          </View>
          <Button
            variant="tinted"
            className="min-h-[52px]"
            onPress={() => {
              cancelled.current = true;
            }}
          >
            إلغاء الإرسال
          </Button>
        </View>
      ) : (
        <Button className="min-h-[52px]" onPress={() => void start()}>
          اختر ملفاً وأرسله إلى الشاشة
        </Button>
      )}
      {note ? (
        <Text accessibilityLiveRegion="polite" className="text-[14px] leading-6 text-muted-foreground">
          {note}
        </Text>
      ) : null}
    </View>
  );
}
