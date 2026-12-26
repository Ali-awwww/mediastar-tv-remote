import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { IconKey } from "@/components/remote/RemoteKey";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { readable } from "@/lib/layout";
import { keyboardScrollProps } from "@/lib/motion";
import { space } from "@/lib/theme";
import { remote, useTv } from "@/lib/tv/remote";

export default function TypeScreen() {
  const insets = useSafeAreaInsets();
  const { link, typing } = useTv();
  const [value, setValue] = useState("");
  const [sent, setSent] = useState("");
  const demo = link === "demo";
  const ready = link === "connected" || demo;

  const send = () => {
    const text = value.trim();
    if (!text || !(remote.type(text) || demo)) return;
    setSent(text);
    setValue("");
  };

  const hint = demo
    ? "وضع التجربة: لا يصل النص إلى أي شاشة."
    : !ready
      ? "الشاشة غير متصلة الآن. انتظر عودة الاتصال ثم أرسل."
      : sent
        ? `أرسلنا «${sent}» إلى الشاشة.`
        : typing
          ? "خانة الكتابة مفتوحة على الشاشة."
          : "افتح خانة الكتابة أو البحث على الشاشة أولًا.";

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView
        {...keyboardScrollProps}
        automaticallyAdjustKeyboardInsets={false}
        className="flex-1 bg-background"
        contentContainerStyle={{
          ...readable,
          gap: space.inset,
          padding: space.margin,
          paddingBottom: insets.bottom + space.margin,
        }}
      >
        <Input
          accessibilityLabel="النص"
          value={value}
          onChangeText={(next) => {
            setValue(next);
            setSent("");
          }}
          onSubmitEditing={send}
          submitBehavior="submit"
          returnKeyType="send"
          placeholder="اكتب هنا"
          autoFocus
          className="min-h-[60px] text-xl"
          style={{ writingDirection: "rtl" }}
        />
        <Text accessibilityLiveRegion="polite" className="text-[15px] leading-6 text-muted-foreground">
          {hint}
        </Text>
        <Button className="min-h-[52px]" disabled={!ready || !value.trim()} style={{ opacity: ready && value.trim() ? 1 : 0.5 }} onPress={send}>
          إرسال إلى الشاشة
        </Button>
        <View className="flex-row gap-item">
          <IconKey
            label="مسح حرف على الشاشة"
            caption="مسح حرف"
            symbol="delete.backward"
            android="backspace"
            repeat
            onFire={() => remote.press("erase") || demo}
          />
          <IconKey
            label="بحث أو إدخال على الشاشة"
            caption="بحث / إدخال"
            symbol="magnifyingglass"
            onFire={() => remote.press("enter") || demo}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
