import { SymbolView } from "expo-symbols";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "@/components/ui/Text";
import { readable } from "@/lib/layout";
import { setMode } from "@/lib/mode";
import { symbolProps } from "@/lib/symbols";
import { space, useThemeColors } from "@/lib/theme";

/** First run only: is this device the remote, or the screen? Changeable later in settings. */
export function ModeChoice() {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const option = (mode: "phone" | "screen", icon: "iphone" | "tv", title: string, body: string) => (
    <Pressable
      accessibilityRole="button"
      onPress={() => setMode(mode)}
      className="min-h-[120px] flex-row items-center gap-item rounded-card bg-card px-inset py-item active:bg-secondary"
    >
      <SymbolView {...symbolProps(icon)} size={40} tintColor={colors.primary} />
      <View className="flex-1 gap-[2px]">
        <Text className="font-heading text-[22px] leading-8">{title}</Text>
        <Text className="text-[15px] leading-6 text-muted-foreground">{body}</Text>
      </View>
    </Pressable>
  );
  return (
    <View
      className="flex-1 justify-center gap-group bg-background px-margin"
      style={{ ...readable, paddingTop: insets.top + space.margin, paddingBottom: insets.bottom + space.margin }}
    >
      <View className="gap-stack">
        <Text className="font-heading text-[34px] leading-[50px]">ما هذا الجهاز؟</Text>
        <Text className="text-[17px] leading-7 text-muted-foreground">
          التطبيق نفسه يعمل في الجهتين. اختر مرة واحدة، ويمكنك التبديل لاحقًا من الإعدادات.
        </Text>
      </View>
      {option("phone", "iphone", "ريموت هاتف", "أتحكم بشاشة على شبكة البيت من هذا الهاتف.")}
      {option(
        "screen",
        "tv",
        "شاشة",
        "هذا الجهاز هو الشاشة. سيظهر رمز اتصال كبير تكتبه في الهاتف مرة واحدة.",
      )}
    </View>
  );
}
