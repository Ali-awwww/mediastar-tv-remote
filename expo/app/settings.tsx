import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SendToTv } from "@/components/remote/SendToTv";
import { ShowcaseButtons } from "@/components/ShowcaseButtons";
import { setMode } from "@/lib/mode";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { readable } from "@/lib/layout";
import { keyboardScrollProps } from "@/lib/motion";
import { space } from "@/lib/theme";
import { remote, useTv } from "@/lib/tv/remote";

export default function SettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { loaded, tv } = useTv();
  const [name, setName] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  if (!tv) return loaded ? <Redirect href="/" /> : <View className="flex-1 bg-background" />;

  const rename = (next: string) => {
    setName(next);
    if (next.trim()) void remote.rename(next.trim());
  };
  const forget = () => {
    router.dismissTo("/");
    void remote.forget();
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView
        {...keyboardScrollProps}
        automaticallyAdjustKeyboardInsets={false}
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1 bg-background"
        contentContainerStyle={{
          ...readable,
          gap: space.group,
          padding: space.margin,
          paddingBottom: insets.bottom + space.margin,
        }}
      >
        <View className="gap-stack">
          <Text className="text-[15px] text-muted-foreground">اسم الشاشة</Text>
          <Input
            accessibilityLabel="اسم الشاشة"
            value={name ?? tv.name}
            onChangeText={rename}
            onBlur={() => setName(null)}
            returnKeyType="done"
            maxLength={30}
            className="min-h-[56px]"
            style={{ writingDirection: "rtl" }}
          />
        </View>

        <View className="gap-item">
          <View className="flex-row items-center justify-between gap-item">
            <Text className="text-[15px] text-muted-foreground">عنوانها في الشبكة</Text>
            <Text className="text-[17px]">{tv.host}</Text>
          </View>
          <Button variant="tinted" className="min-h-[52px]" onPress={() => router.push("/pair")}>
            ربط من جديد
          </Button>
        </View>

        {confirming ? (
          <View className="gap-item rounded-card bg-card p-inset">
            <Text className="text-[17px] leading-7">سيحتاج هذا الهاتف إلى رمز جديد ليتحكم بها مرة أخرى.</Text>
            <View className="flex-row gap-item">
              <Button variant="tinted" className="min-h-[52px] flex-1" onPress={() => setConfirming(false)}>
                إبقاء الشاشة
              </Button>
              <Button className="min-h-[52px] flex-1 bg-destructive active:bg-destructive/80" onPress={forget}>
                حذف الشاشة
              </Button>
            </View>
          </View>
        ) : (
          <Button
            variant="ghost"
            className="min-h-[52px]"
            textClassName="text-destructive"
            onPress={() => setConfirming(true)}
          >
            حذف الشاشة من التطبيق
          </Button>
        )}
        <View className="gap-item">
          <Text className="text-[15px] text-muted-foreground">وضع هذا الجهاز</Text>
          <Button variant="tinted" className="min-h-[52px]" onPress={() => { setMode("screen"); router.dismissTo("/"); }}>
            هذا الجهاز هو الشاشة
          </Button>
        </View>
        <SendToTv />
        <ShowcaseButtons />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
