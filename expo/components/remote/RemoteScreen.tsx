import { useRouter } from "expo-router";
import type { SFSymbol } from "expo-symbols";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { impact } from "@/lib/haptics";
import { space } from "@/lib/theme";
import type { Link } from "@/lib/tv/controller";
import { remote, useTv } from "@/lib/tv/remote";
import type { KeyName } from "@/lib/tv/session";

import { DirectionPad } from "./DirectionPad";
import { ShareFile } from "./ShareFile";
import { Display } from "./Display";
import { IconKey, KeyIcon, RemoteKey } from "./RemoteKey";

const ECHO_TIME = 1600;
const MAX_WIDTH = 420;
/** Everything on the screen but the direction pad, at the default text size. */
const OTHER_KEYS = 440;

const STATUS: Record<Link, string> = {
  connecting: "جارٍ الاتصال بالشاشة",
  connected: "متصل",
  offline: "لا نصل إلى الشاشة، نعيد المحاولة",
  unpaired: "الشاشة لا تعرف هذا الهاتف",
  unavailable: "الاتصال غير متاح هنا",
  demo: "الأوامر لا تصل إلى أي شاشة",
};

const APPS = [
  { name: "YouTube", link: "https://www.youtube.com" },
  { name: "Netflix", link: "https://www.netflix.com/title" },
] as const;

export function RemoteScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { tv, link, on, volume } = useTv();
  const [echo, setEcho] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const demo = link === "demo";
  const show = (text: string) => {
    clearTimeout(timer.current);
    setEcho(text);
    timer.current = setTimeout(() => setEcho(""), ECHO_TIME);
  };
  /** Shows a command on the display only when it really left the phone. */
  const report = (label: string, sent: boolean) => {
    if (sent || demo) show(label);
    return sent || demo;
  };
  const onKey = (key: KeyName, label: string) => report(label, remote.press(key));
  const key = (name: KeyName, label: string) => ({ label, onFire: () => onKey(name, label) });

  const body = Math.min(width, MAX_WIDTH) - space.margin * 2;
  const room = height - insets.top - insets.bottom - OTHER_KEYS - (demo ? 64 : 0);
  const pad = Math.round(Math.max(208, Math.min(room, body - space.group, 300)));

  return (
    <ScrollView
      className="flex-1 bg-background"
      alwaysBounceVertical={false}
      contentContainerStyle={{
        flexGrow: 1,
        width: "100%",
        maxWidth: MAX_WIDTH,
        alignSelf: "center",
        justifyContent: "space-between",
        gap: space.item,
        paddingHorizontal: space.margin,
        paddingTop: insets.top + space.stack,
        paddingBottom: insets.bottom + space.item,
        // A remote is laid out by hand and eye, not by reading order: back stays left, volume stays left.
        direction: "ltr",
      }}
    >
      <View className="flex-row items-stretch gap-item">
        <Display
          line={echo || (demo ? "وضع التجربة" : (tv?.name ?? ""))}
          status={link === "connected" && !on ? "الشاشة مطفأة" : STATUS[link]}
          reading={volume?.max ? (volume.muted ? "الصوت مكتوم" : `الصوت ${volume.level}`) : undefined}
          lit={link === "connected"}
          action={demo ? "إنهاء التجربة" : "إعدادات الشاشة"}
          onPress={() => (demo ? remote.demo(false) : router.push("/settings"))}
        />
        <RemoteKey {...key("power", "تشغيل وإطفاء")} className="w-[72px] rounded-card bg-card">
          {(pressed) => <KeyIcon symbol="power" lit={pressed} size={28} />}
        </RemoteKey>
      </View>

      {tv?.kind === "companion" && !demo ? (
        <Text className="text-center text-[13px] leading-5 text-muted-foreground">
          التحكم عبر التطبيق على الشاشة: الأسهم وموافق والروابط تعمل داخل التطبيق، أما الصوت والتشغيل
          فلا يستطيع التطبيق تغييرهما في الجهاز.
        </Text>
      ) : null}
      {tv?.kind === "companion" && !demo && link === "connected" ? <ShareFile tv={tv} /> : null}
      {demo || link === "unpaired" ? (
        <Button
          className="min-h-[52px]"
          onPress={() => (demo ? remote.demo(false) : router.push("/pair"))}
        >
          {demo ? "إنهاء التجربة وربط شاشة" : "اربط الهاتف من جديد"}
        </Button>
      ) : null}
      {link === "unpaired" ? null : (
        <View className="flex-row gap-item">
          {APPS.map((app) => (
            <RemoteKey
              key={app.name}
              label={app.name}
              onFire={() => report(app.name, remote.open(app.link))}
              className="min-h-[52px] flex-1 rounded-card bg-card"
            >
              {() => <Text className="font-heading text-[15px] text-foreground">{app.name}</Text>}
            </RemoteKey>
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="الكتابة على الشاشة"
            onPress={() => {
              impact();
              router.push("/type");
            }}
            className="min-h-[52px] flex-1 flex-row items-center justify-center gap-stack rounded-card bg-card active:bg-secondary"
          >
            <KeyIcon symbol="keyboard" size={22} />
            <Text className="font-heading text-[15px] text-foreground">كتابة</Text>
          </Pressable>
        </View>
      )}

      <View className="items-center py-stack">
        <DirectionPad size={pad} lit={link === "connected"} onKey={onKey} />
      </View>

      <View className="flex-row gap-item">
        <IconKey {...key("back", "رجوع")} symbol="arrow.uturn.backward" caption="رجوع" />
        <IconKey {...key("home", "الرئيسية")} symbol="house.fill" caption="الرئيسية" />
        <IconKey {...key("menu", "القائمة")} symbol="line.3.horizontal" android="menu" caption="القائمة" />
      </View>

      <View className="flex-row gap-item">
        <Rocker
          name="الصوت"
          up={{ ...key("volumeUp", "رفع الصوت"), symbol: "plus" }}
          down={{ ...key("volumeDown", "خفض الصوت"), symbol: "minus" }}
        />
        <View className="flex-1 gap-item">
          <View className="flex-1 flex-row gap-item">
            <IconKey {...key("rewind", "ترجيع")} symbol="backward.fill" android="fast_rewind" />
            <IconKey {...key("forward", "تقديم")} symbol="forward.fill" android="fast_forward" />
          </View>
          <View className="flex-1 flex-row gap-item">
            <IconKey {...key("mute", "كتم الصوت")} symbol="speaker.slash.fill" />
            <IconKey {...key("playPause", "تشغيل وإيقاف مؤقت")} symbol="playpause.fill" android="play_pause" />
          </View>
        </View>
        <Rocker
          name="القناة"
          up={{ ...key("channelUp", "القناة التالية"), symbol: "chevron.up" }}
          down={{ ...key("channelDown", "القناة السابقة"), symbol: "chevron.down" }}
        />
      </View>
    </ScrollView>
  );
}

type Half = { label: string; onFire: () => boolean; symbol: SFSymbol };

/** One tall key with two ends. */
function Rocker({ name, up, down }: { name: string; up: Half; down: Half }) {
  const half = ({ label, onFire, symbol }: Half) => (
    <RemoteKey label={label} onFire={onFire} repeat className="min-h-[56px] self-stretch">
      {(pressed) => <KeyIcon symbol={symbol} lit={pressed} size={26} />}
    </RemoteKey>
  );
  return (
    <View className="w-[76px] items-center justify-between overflow-hidden rounded-hero bg-card">
      {half(up)}
      <Text className="text-[13px] leading-5 text-muted-foreground">{name}</Text>
      {half(down)}
    </View>
  );
}
