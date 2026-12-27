import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useRef, useState } from "react";
import { Linking, Pressable, ScrollView, Share, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { readable } from "@/lib/layout";
import { setMode } from "@/lib/mode";
import { space } from "@/lib/theme";
import { ACTED_KEYS, COMPANION_PORT, KEY_LABEL } from "@/lib/tv/companion";
import { canConnect, openReceivedFile, ownAddress, phoneName, randomCode, startScreen } from "@/lib/tv/device";
import { formatBytes, isApk, percent } from "@/lib/tv/share";
import { pairLink as httpsPairLink } from "@/lib/tv/pairLink";
import type { KeyName } from "@/lib/tv/session";

import { QrCode } from "./QrCode";
import { SHOWCASE_URL } from "./SendToTv";

const TOKENS_KEY = "screen-tokens";
const SCREEN_NAME = "شاشة ميديا ستار";

/** Tiles the phone's arrows move between and OK opens — real actions inside this app. */
const TILES = [
  { name: "YouTube", url: "https://www.youtube.com" },
  { name: "Netflix", url: "https://www.netflix.com/title" },
  { name: "تطبيقات أبو معاذ", url: SHOWCASE_URL },
  { name: "إعدادات الجهاز", url: "" },
] as const;

/** Keys an ordinary app cannot perform for the whole device; shown, never faked. */
const SHOWN_ONLY: Partial<Record<KeyName, string>> = {
  volumeUp: "وصلنا الزر، لكن التطبيق لا يستطيع رفع صوت الجهاز. استخدم ريموت الشاشة للصوت.",
  volumeDown: "وصلنا الزر، لكن التطبيق لا يستطيع خفض صوت الجهاز. استخدم ريموت الشاشة للصوت.",
  mute: "وصلنا الزر، لكن التطبيق لا يستطيع كتم صوت الجهاز.",
  power: "وصلنا الزر، لكن التطبيق لا يستطيع تشغيل الشاشة أو إطفاءها.",
  home: "وصلنا الزر، لكن التطبيق لا يستطيع الخروج إلى واجهة الجهاز.",
  menu: "وصلنا الزر، ولا قائمة له داخل هذا التطبيق.",
  playPause: "وصلنا الزر، ولا وسائط تعمل داخل هذا التطبيق الآن.",
  rewind: "وصلنا الزر، ولا وسائط تعمل داخل هذا التطبيق الآن.",
  forward: "وصلنا الزر، ولا وسائط تعمل داخل هذا التطبيق الآن.",
  channelUp: "وصلنا الزر، ولا قنوات داخل هذا التطبيق.",
  channelDown: "وصلنا الزر، ولا قنوات داخل هذا التطبيق.",
  erase: "وصلنا الزر، ولا نص يُحرَّر هنا الآن.",
};

/**
 * This device is the screen: it announces itself, shows the pairing code big, and acts on
 * the keys it honestly can. Paired phones are remembered, so the code is typed once.
 */
export function ScreenMode() {
  const insets = useSafeAreaInsets();
  const [code, setCode] = useState("");
  const [tokens, setTokens] = useState<string[] | null>(null);
  const [announced, setAnnounced] = useState("");
  const [address, setAddress] = useState("");
  const [clients, setClients] = useState(0);
  const [listening, setListening] = useState<boolean | null>(null);
  const [lastKey, setLastKey] = useState("");
  const [note, setNote] = useState("");
  const [typed, setTyped] = useState("");
  const [focus, setFocus] = useState(0);
  const [incoming, setIncoming] = useState<{ name: string; size: number; received: number } | null>(null);
  const [received, setReceived] = useState<Array<{ name: string; size: number; uri: string; mime: string }>>([]);
  const focusRef = useRef(0);
  focusRef.current = focus;

  useEffect(() => {
    setCode(randomCode());
    void ownAddress().then(setAddress);
    void AsyncStorage.getItem(TOKENS_KEY)
      .then((saved) => setTokens(saved ? (JSON.parse(saved) as string[]) : []))
      .catch(() => setTokens([]));
  }, []);

  useEffect(() => {
    if (!code || tokens === null || !canConnect) return;
    const screen = startScreen({
      name: SCREEN_NAME,
      code,
      tokens,
      events: {
        onPaired: (token, phone) => {
          setTokens((current) => {
            const next = [...(current ?? []), token];
            void AsyncStorage.setItem(TOKENS_KEY, JSON.stringify(next)).catch(() => {});
            return next;
          });
          setNote(`ارتبط ${phone || "هاتف"} بهذه الشاشة. لن يحتاج الرمز مرة أخرى.`);
        },
        onClients: setClients,
        onFile: (file) => {
          if (file.savedUri) {
            setIncoming(null);
            setReceived((current) =>
              [{ name: file.name, size: file.size, uri: file.savedUri ?? "", mime: file.mime }, ...current].slice(0, 20),
            );
            setNote(`وصل «${file.name}» من الهاتف وحُفظ هنا.`);
          } else {
            setIncoming({ name: file.name, size: file.size, received: file.received });
          }
        },
        onKey: (key) => {
          setLastKey(KEY_LABEL[key]);
          if (!ACTED_KEYS.has(key)) return setNote(SHOWN_ONLY[key] ?? "وصلنا الزر.");
          setNote("");
          if (key === "back") return setTyped("");
          if (key === "ok" || key === "enter") {
            const tile = TILES[focusRef.current];
            setNote(`نفتح ${tile.name}`);
            return void (tile.url ? Linking.openURL(tile.url) : Linking.openSettings());
          }
          const delta = key === "left" ? -1 : key === "right" ? 1 : key === "up" ? -2 : 2;
          setFocus((current) => Math.min(TILES.length - 1, Math.max(0, current + delta)));
        },
        onOpen: (url) => {
          setLastKey("فتح رابط");
          setNote("نفتح الرابط الذي أرسله الهاتف.");
          void Linking.openURL(url);
        },
        onText: (value) => {
          setLastKey("نص من الهاتف");
          setTyped(value);
        },
      },
    });
    screen.published.then(setAnnounced).catch(() => setAnnounced(""));
    void screen.listening.then(setListening);
    return () => screen.stop();
    // Tokens are read at start; new pairings join the running server by themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, tokens === null]);

  const forgetPhones = () => {
    void AsyncStorage.removeItem(TOKENS_KEY).catch(() => {});
    setTokens([]);
    setCode(randomCode());
    setNote("أُلغي ربط كل الهواتف. اكتب الرمز الجديد في الهاتف لربطه من جديد.");
  };

  // https, not the app scheme: a custom-scheme link is dead text in WhatsApp. The page
  // opens this app on the phone and falls back to install + code instructions.
  const pairLink = address ? httpsPairLink({ host: address, port: COMPANION_PORT, code }) : SHOWCASE_URL;

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerStyle={{
        ...readable,
        flexGrow: 1,
        gap: space.group,
        paddingHorizontal: space.margin,
        paddingTop: insets.top + space.margin,
        paddingBottom: insets.bottom + space.margin,
      }}
    >
      <View className="gap-stack">
        <Text className="font-heading text-[34px] leading-[50px]">هذا الجهاز هو الشاشة</Text>
        <Text className="text-[17px] leading-7 text-muted-foreground">
          {announced || SCREEN_NAME}
          {phoneName ? ` · ${phoneName}` : ""}
          {address ? ` · ${address}` : ""}
        </Text>
        <Text accessibilityLiveRegion="polite" className="text-[15px] leading-6 text-muted-foreground">
          {!canConnect
            ? "هذه النسخة لا تستطيع فتح الاتصال. ثبّت النسخة الأحدث على الشاشة."
            : listening === false
              ? "تعذّر فتح باب الاتصال على هذه الشاشة، فلن يصل الهاتف. أغلق التطبيق وافتحه من جديد، وإن بقيت الرسالة حدّث التطبيق على الشاشة."
            : clients
              ? `الهاتف متصل الآن (${clients}). أزرار الريموت تصل إلى هنا.`
              : "بانتظار الهاتف. افتح التطبيق فيه، واختر هذه الشاشة، واكتب الرمز."}
        </Text>
      </View>

      <View className="items-center gap-item rounded-card bg-card p-inset">
        <Text className="text-[15px] text-muted-foreground">رمز الاتصال</Text>
        <Text
          selectable
          accessibilityLabel={`رمز الاتصال ${code.split("").join(" ")}`}
          className="font-heading text-primary"
          style={{ direction: "ltr", fontSize: 76, lineHeight: 92, letterSpacing: 10 }}
        >
          {code || "------"}
        </Text>
        <QrCode value={pairLink} size={190} />
        <Text className="text-center text-[13px] leading-5 text-muted-foreground">
          أو امسح الرمز بكاميرا الهاتف لربطه مباشرة.
        </Text>
        <Text selectable className="text-center text-[13px] leading-5 text-muted-foreground" style={{ direction: "ltr" }}>
          {pairLink}
        </Text>
        <Button
          variant="tinted"
          className="min-h-[52px]"
          onPress={() =>
            void Share.share({
              message: `اربط هاتفك بهذه الشاشة من هنا: ${pairLink}`,
              url: pairLink,
            }).catch(() => {})
          }
        >
          مشاركة رابط الاتصال
        </Button>
      </View>

      {incoming ? (
        <View className="gap-stack rounded-card bg-card p-inset">
          <Text accessibilityLiveRegion="polite" className="text-[16px] leading-7">
            يصل من الهاتف: {incoming.name} — {percent(incoming.received, incoming.size)}٪ (
            {formatBytes(incoming.received)} من {formatBytes(incoming.size)})
          </Text>
          <View className="h-2 overflow-hidden rounded-full bg-secondary" style={{ direction: "ltr" }}>
            <View className="h-full bg-primary" style={{ width: `${percent(incoming.received, incoming.size)}%` }} />
          </View>
        </View>
      ) : null}
      {received.length ? (
        <View className="gap-item rounded-card bg-card p-inset">
          <Text className="font-heading text-[17px]">ملفات وصلت من الهاتف</Text>
          {received.map((file) => (
            <View key={file.uri} className="flex-row items-center gap-item">
              <Text className="flex-1 text-[15px] leading-6">
                {file.name} · {formatBytes(file.size)}
              </Text>
              <Button
                variant="tinted"
                className="min-h-[52px]"
                onPress={() =>
                  void openReceivedFile(file.uri, file.mime).then((opened) => {
                    if (!opened) setNote("لا تطبيق على هذه الشاشة يفتح هذا الملف.");
                  })
                }
              >
                {isApk(file.name) ? "تثبيت" : "فتح"}
              </Button>
            </View>
          ))}
          <Text className="text-[13px] leading-5 text-muted-foreground">
            التثبيت يفتح مثبت أندرويد ويطلب تأكيدك، ولا يُثبَّت شيء وحده.
          </Text>
        </View>
      ) : null}
      {lastKey ? (
        <View className="items-center gap-stack rounded-card bg-card p-inset">
          <Text className="text-[13px] text-muted-foreground">آخر زر وصل من الهاتف</Text>
          <Text accessibilityLiveRegion="polite" className="font-heading text-[30px] leading-[44px]">
            {lastKey}
          </Text>
          {typed ? <Text className="text-[17px] leading-7">{typed}</Text> : null}
        </View>
      ) : null}
      {note ? (
        <Text accessibilityLiveRegion="polite" className="text-[15px] leading-6 text-muted-foreground">
          {note}
        </Text>
      ) : null}

      <View className="gap-item">
        <Text className="text-[15px] leading-6 text-muted-foreground">
          الأسهم في الهاتف تحرّك التحديد هنا، و«موافق» يفتح المحدَّد:
        </Text>
        <View className="flex-row flex-wrap gap-item" style={{ direction: "ltr" }}>
          {TILES.map((tile, index) => (
            <Pressable
              key={tile.name}
              accessibilityRole="button"
              onPress={() => {
                setFocus(index);
                void (tile.url ? Linking.openURL(tile.url) : Linking.openSettings());
              }}
              className={`min-h-[72px] flex-1 items-center justify-center rounded-card px-inset ${
                index === focus ? "bg-primary" : "bg-card"
              }`}
              style={{ flexBasis: "45%" }}
            >
              <Text
                className={`font-heading text-[17px] ${index === focus ? "text-primary-foreground" : "text-foreground"}`}
              >
                {tile.name}
              </Text>
            </Pressable>
          ))}
        </View>
        <Text className="text-[13px] leading-5 text-muted-foreground">
          بصراحة: هذا التطبيق على الشاشة يعرض كل زر يصله ويتحرك داخل نفسه ويفتح الروابط، لكنه لا يغيّر
          صوت الجهاز ولا يطفئه ولا يتحكم بالتطبيقات الأخرى.
        </Text>
      </View>

      <View className="gap-item">
        <Button variant="tinted" className="min-h-[52px]" onPress={() => setCode(randomCode())}>
          رمز جديد
        </Button>
        <Button variant="tinted" className="min-h-[52px]" onPress={forgetPhones}>
          إلغاء ربط كل الهواتف
        </Button>
        <Button variant="ghost" className="min-h-[52px]" onPress={() => setMode("phone")}>
          هذا الجهاز ريموت هاتف
        </Button>
      </View>
    </ScrollView>
  );
}
