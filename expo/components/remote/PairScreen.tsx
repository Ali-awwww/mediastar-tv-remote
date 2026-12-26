import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { SymbolView } from "expo-symbols";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { success } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import { keyboardScrollProps } from "@/lib/motion";
import { symbolProps } from "@/lib/symbols";
import { fonts, space, useThemeColors } from "@/lib/theme";
import type { Tv } from "@/lib/tv/controller";
import { canConnect, discover, identity } from "@/lib/tv/device";
import { cleanCode, parseAddress } from "@/lib/tv/input";
import { autoChoice, type FoundTv } from "@/lib/tv/nearby";
import { remote, useTv } from "@/lib/tv/remote";
import { type Failure, type Pairing, TvError } from "@/lib/tv/session";

const SEARCH_PATIENCE = 14_000;
/** Time for a second TV to show up before the only one is asked for its code. */
const SETTLE = 2000;
const TV_NAME = "شاشة ميديا ستار";

const toTv = ({ host, service }: FoundTv): Tv => ({ name: service ?? TV_NAME, host, service });

type Step =
  | { at: "choose" }
  | { at: "asking"; tv: Tv }
  | { at: "code"; tv: Tv; pairing: Pairing }
  | { at: "failed"; tv: Tv; reason: Failure };

const FAILURES: Record<Failure, { title: string; body: string }> = {
  unsupported: {
    title: "هذا الجهاز لا يقبل التحكم عبر الواي فاي",
    body: "وصلنا إلى الجهاز، لكن خدمة ريموت Google TV ليست عليه. إذا كنت كتبت العنوان بنفسك، فتأكد أنه عنوان الشاشة. وإذا كان صحيحًا، فشاشتك تحتاج طريقة تحكم أخرى.",
  },
  unreachable: {
    title: "لم نصل إلى الشاشة",
    body: "تأكد أن الشاشة تعمل، وأنها والهاتف على شبكة الواي فاي نفسها. على الآيفون، اسمح للتطبيق باستخدام «الشبكة المحلية» من الإعدادات.",
  },
  rejected: {
    title: "أغلقت الشاشة الاتصال",
    body: "قد تكون نافذة الرمز أُغلقت على الشاشة أو انتهى وقتها. أعد المحاولة واكتب الرمز الجديد.",
  },
  changed: { title: "هذه شاشة مختلفة", body: "أعد البحث واختر شاشتك من القائمة." },
  "wrong-code": { title: "الرمز غير صحيح", body: "أعد المحاولة، وستعرض الشاشة رمزًا جديدًا." },
  unavailable: {
    title: "الاتصال غير متاح هنا",
    body:
      Platform.OS === "web"
        ? "البحث عن الشاشة والتحكم بها يعملان من التطبيق المثبّت على الهاتف."
        : "هذه نسخة قديمة من التطبيق لا تستطيع الاتصال بالشاشة. ثبّت النسخة الأحدث.",
  },
};

type PairProps = {
  onPaired?: () => void;
  header?: boolean;
  /** The TV to pair again: it is asked for its code at once. */
  again?: Tv | null;
};

/** Finds the TV, asks it for its code, and hands it to the remote. */
export function PairScreen({ onPaired, header, again }: PairProps) {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>(again ? { at: "asking", tv: again } : { at: "choose" });
  /** The pairing on screen; leaving it lets the TV close its code. */
  const current = useRef<Pairing | null>(null);
  const attempt = useRef(0);
  const paired = useRef(false);

  const leave = () => {
    attempt.current++;
    current.current?.cancel();
    current.current = null;
  };

  const ask = async (tv: Tv) => {
    leave();
    const id = attempt.current;
    setStep({ at: "asking", tv });
    try {
      const pairing = await remote.pair(tv);
      if (id !== attempt.current) return pairing.cancel();
      current.current = pairing;
      setStep({ at: "code", tv, pairing });
    } catch (error) {
      if (id === attempt.current) setStep({ at: "failed", tv, reason: error instanceof TvError ? error.reason : "unreachable" });
    }
  };

  useEffect(() => {
    // Made while the person looks for the TV, so the first pairing does not wait for it.
    if (canConnect) identity().catch(() => {});
    // Without the remembered key: the TV may have made a new one, and the code vouches for it.
    if (again) void ask({ name: again.name, host: again.host, service: again.service });
    return () => {
      leave();
      // Coming from a paired TV without finishing: its remote takes the line back.
      if (!paired.current) remote.retry();
    };
  }, []);

  const restart = () => {
    leave();
    setStep({ at: "choose" });
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView
        {...keyboardScrollProps}
        automaticallyAdjustKeyboardInsets={false}
        className="flex-1 bg-background"
        contentContainerStyle={{ ...readable, flexGrow: 1, paddingBottom: insets.bottom + space.margin }}
      >
        {step.at === "choose" ? (
          <Choose onChoose={ask} header={header} />
        ) : (
          <View className="flex-1 gap-margin px-margin" style={{ paddingTop: header ? space.group : insets.top + space.pause }}>
            {step.at === "asking" ? (
              <Message title={`نطلب الرمز من ${step.tv.name}`} body="سيظهر على الشاشة رمز من ستة أحرف وأرقام.">
                <View className="items-start py-item">
                  <ActivityIndicator />
                </View>
                <Button variant="tinted" className="min-h-[52px]" onPress={restart}>
                  إلغاء
                </Button>
              </Message>
            ) : step.at === "code" ? (
              <Code
                pairing={step.pairing}
                onFailed={(reason) => setStep({ at: "failed", tv: step.tv, reason })}
                onDone={async () => {
                  success();
                  current.current = null;
                  paired.current = true;
                  await remote.use(step.tv);
                  onPaired?.();
                }}
                onCancel={restart}
              />
            ) : (
              <Message {...FAILURES[step.reason]}>
                <Button className="min-h-[52px]" onPress={() => ask(step.tv)}>
                  إعادة المحاولة
                </Button>
                <Button variant="tinted" className="min-h-[52px]" onPress={restart}>
                  اختيار شاشة أخرى
                </Button>
              </Message>
            )}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Message({ title, body, children }: { title: string; body: string; children: ReactNode }) {
  return (
    <>
      <View className="gap-stack">
        <Text className="font-heading text-[28px] leading-[42px]">{title}</Text>
        <Text className="text-[17px] leading-7 text-muted-foreground">{body}</Text>
      </View>
      <View className="gap-item">{children}</View>
    </>
  );
}

function Choose({ onChoose, header }: { onChoose: (tv: Tv) => void; header?: boolean }) {
  const colors = useThemeColors();
  const [found, setFound] = useState<FoundTv[]>([]);
  const [slow, setSlow] = useState(false);
  const [manual, setManual] = useState(false);
  const [address, setAddress] = useState("");
  const [invalid, setInvalid] = useState(false);

  const { auto } = useTv();
  const choice = manual ? null : autoChoice(auto, found);
  useEffect(() => {
    if (!choice) return;
    const timer = setTimeout(() => onChoose(toTv(choice)), SETTLE);
    return () => clearTimeout(timer);
  }, [choice?.host, choice?.service]);

  useEffect(() => {
    const stop = discover(setFound);
    const timer = setTimeout(() => setSlow(true), SEARCH_PATIENCE);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, []);

  const submit = () => {
    const host = parseAddress(address);
    setInvalid(!host);
    if (host) onChoose({ name: TV_NAME, host });
  };

  return (
    <>
      <View style={{ aspectRatio: header ? 1.9 : 1.35 }}>
        <Image
          source={require("@/assets/tv-room.jpg")}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessibilityElementsHidden
        />
        <LinearGradient colors={["transparent", colors.background]} locations={[0.6, 1]} style={StyleSheet.absoluteFill} />
      </View>
      <View className="gap-group px-margin">
        <View className="gap-stack">
          <Text className="font-heading text-[34px] leading-[50px]">أين شاشتك؟</Text>
          <Text className="text-[17px] leading-7 text-muted-foreground">
            شغّلها، وتأكد أنها والهاتف على شبكة الواي فاي نفسها.
          </Text>
        </View>

        <View className="overflow-hidden rounded-card bg-card">
          {found.map((tv) => (
            <Pressable
              key={tv.host}
              accessibilityRole="button"
              onPress={() => onChoose(toTv(tv))}
              className="min-h-[64px] flex-row items-center gap-item border-b-hairline border-border px-inset py-item active:bg-secondary"
            >
              <SymbolView {...symbolProps("tv")} size={26} tintColor={colors.primary} />
              <Text className="flex-1 font-heading text-[17px]">{tv.service ?? TV_NAME}</Text>
              {tv.service ? null : <Text className="text-[15px] text-muted-foreground">{tv.host}</Text>}
              <SymbolView {...symbolProps("chevron.left")} size={18} tintColor={colors.mutedForeground} />
            </Pressable>
          ))}
          <View className="min-h-[64px] flex-row items-center gap-item px-inset py-item">
            {canConnect ? (
              <>
                <ActivityIndicator />
                <Text className="flex-1 text-[15px] leading-6 text-muted-foreground">
                  {choice
                    ? "وجدنا شاشتك، وسيظهر الرمز عليها"
                    : found.length
                      ? "نبحث عن شاشات أخرى"
                      : slow
                        ? "لم تظهر شاشة بعد. ما زلنا نبحث، ويمكنك كتابة عنوانها."
                        : "نبحث في شبكة البيت"}
                </Text>
              </>
            ) : (
              <>
                <SymbolView {...symbolProps("iphone")} size={26} tintColor={colors.primary} />
                <Text className="flex-1 text-[15px] leading-6 text-muted-foreground">{FAILURES.unavailable.body}</Text>
              </>
            )}
          </View>
        </View>

        <View className="gap-item">
          {manual ? (
            <View className="gap-item">
              <Text className="text-[15px] leading-6 text-muted-foreground">
                عنوان الشاشة (IP) موجود في إعداداتها، عند الشبكة المتصلة.
              </Text>
              <Input
                accessibilityLabel="عنوان الشاشة"
                value={address}
                onChangeText={(value) => {
                  setAddress(value);
                  setInvalid(false);
                }}
                onSubmitEditing={submit}
                placeholder="192.168.1.5"
                keyboardType={Platform.OS === "ios" ? "numbers-and-punctuation" : "decimal-pad"}
                autoCorrect={false}
                autoFocus
                className="min-h-[56px] text-xl"
                style={{ direction: "ltr", textAlign: "center" }}
              />
              {invalid ? (
                <Text className="text-[15px] text-destructive">اكتب أربعة أرقام بينها نقاط، مثل 192.168.1.5</Text>
              ) : null}
              <Button className="min-h-[52px]" onPress={submit}>
                اتصال
              </Button>
            </View>
          ) : (
            <Button variant="tinted" className="min-h-[52px]" onPress={() => setManual(true)}>
              كتابة عنوان الشاشة
            </Button>
          )}
          {header ? null : (
            <Button variant="ghost" className="min-h-[52px]" onPress={() => remote.demo(true)}>
              تجربة الأزرار بدون شاشة
            </Button>
          )}
        </View>
      </View>
    </>
  );
}

type CodeProps = {
  pairing: Pairing;
  onDone: () => void;
  onFailed: (reason: Failure) => void;
  onCancel: () => void;
};

function Code({ pairing, onDone, onFailed, onCancel }: CodeProps) {
  const colors = useThemeColors();
  const [code, setCode] = useState("");
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);

  const change = async (value: string) => {
    const next = cleanCode(value);
    setCode(next);
    setWrong(false);
    if (next.length < 6 || busy) return;
    setBusy(true);
    try {
      await pairing.finish(next);
      onDone();
    } catch (error) {
      const reason = error instanceof TvError ? error.reason : "unreachable";
      setBusy(false);
      if (reason === "wrong-code") setWrong(true);
      else onFailed(reason);
    }
  };

  return (
    <Message title="اكتب الرمز الظاهر على الشاشة" body="ستة أحرف إنجليزية وأرقام. تكتبه مرة واحدة فقط.">
      <TextInput
        accessibilityLabel="رمز الربط"
        value={code}
        onChangeText={change}
        editable={!busy}
        autoFocus
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        spellCheck={false}
        placeholder="------"
        placeholderTextColor={colors.mutedForeground}
        selectionColor={colors.primary}
        className="min-h-[96px] rounded-card border border-border bg-glass text-primary"
        style={{ direction: "ltr", textAlign: "center", fontFamily: fonts.display, fontSize: 56, letterSpacing: 8 }}
      />
      {wrong ? (
        <Text accessibilityLiveRegion="polite" className="text-[15px] leading-6 text-destructive">
          الرمز لا يطابق ما على الشاشة. راجعه وصحّحه.
        </Text>
      ) : null}
      {busy ? <ActivityIndicator /> : null}
      <Button variant="tinted" className="min-h-[52px]" onPress={onCancel}>
        إلغاء
      </Button>
    </Message>
  );
}
