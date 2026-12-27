import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { SymbolView } from "expo-symbols";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Text } from "@/components/ui/Text";
import { success } from "@/lib/haptics";
import { readable } from "@/lib/layout";
import { setMode } from "@/lib/mode";
import { keyboardScrollProps } from "@/lib/motion";
import type { SFSymbol } from "expo-symbols";

import { symbolProps } from "@/lib/symbols";
import { fonts, space, useThemeColors } from "@/lib/theme";
import type { Tv } from "@/lib/tv/controller";
import { COMPANION_PORT } from "@/lib/tv/companion";
import { canConnect, discoverDevices, identity, pairCompanion, pairCompanionByCode } from "@/lib/tv/device";
import { CAPABILITY_LABEL, type DeviceKind, type FoundDevice, isScreen } from "@/lib/tv/devices";
import { cleanCode, parseAddress } from "@/lib/tv/input";
import { parsePairLink } from "@/lib/tv/pairLink";
import { ScanCode } from "./ScanCode";
import { autoChoice, type FoundTv } from "@/lib/tv/nearby";
import { remote, useTv } from "@/lib/tv/remote";
import { type Failure, type Pairing, TvError } from "@/lib/tv/session";

import { SendToTv } from "./SendToTv";

/** The search always ends: after this the spinner stops and the result stands with a retry. */
const SEARCH_LIMIT = 20_000;
/** Time for a second TV to show up before the only one is asked for its code. */
const SETTLE = 2000;
const TV_NAME = "شاشة ميديا ستار";
const KIND_LABEL_FALLBACK = "جهاز";

const toTv = ({ host, service }: FoundTv): Tv => ({ name: service ?? TV_NAME, host, service });

const KIND_ICON: Record<DeviceKind, SFSymbol> = {
  tv: "tv",
  cast: "tv",
  media: "play.circle",
  printer: "printer",
  router: "wifi",
  computer: "iphone",
  phone: "iphone",
  storage: "folder",
  "smart-home": "house",
  speaker: "speaker.wave.2",
  unknown: "globe",
};

type Step =
  | { at: "choose" }
  | { at: "companion"; device: FoundDevice; code?: string }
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
  /** From a QR scanned off the screen: pair with it by its code at once. */
  companionLink?: { host: string; port: number; code: string };
};

/** Finds the TV, asks it for its code, and hands it to the remote. */
export function PairScreen({ onPaired, header, again, companionLink }: PairProps) {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>(
    companionLink
      ? {
          at: "companion",
          device: {
            host: companionLink.host,
            name: "شاشة ميديا ستار",
            kind: "tv",
            capability: "companion",
            port: companionLink.port,
          },
          code: companionLink.code,
        }
      : again
        ? { at: "asking", tv: again }
        : { at: "choose" },
  );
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

  const askCompanion = async (device: FoundDevice, code: string) => {
    const port = device.port ?? COMPANION_PORT;
    // A known host first (QR, discovery). If it does not answer — stale address, or the
    // phone's VPN swallowed the direct route — the code itself searches the network:
    // every screen running this app is asked, and the code picks its own.
    let host = device.host;
    let pairedWith: { token: string; name: string };
    try {
      if (!host) throw new TvError("unreachable");
      pairedWith = await pairCompanion(host, port, code);
    } catch (error) {
      if (error instanceof TvError && error.reason === "wrong-code") throw error;
      const found = await pairCompanionByCode(code);
      host = found.host;
      pairedWith = found;
    }
    success();
    paired.current = true;
    await remote.use({
      name: pairedWith.name || device.name,
      host,
      service: device.service ?? device.name,
      kind: "companion",
      port,
      token: pairedWith.token,
    });
    onPaired?.();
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
          <Choose onChoose={ask} onCompanion={(device, code) => setStep({ at: "companion", device, code })} header={header} />
        ) : (
          <View className="flex-1 gap-margin px-margin" style={{ paddingTop: header ? space.group : insets.top + space.pause }}>
            {step.at === "companion" ? (
              <CompanionCode
                device={step.device}
                initial={step.code}
                onPair={(code) => askCompanion(step.device, code)}
                onCancel={restart}
              />
            ) : step.at === "asking" ? (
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
                onDone={async (modulus) => {
                  success();
                  current.current = null;
                  paired.current = true;
                  // The key the code vouched for, saved now: later connections trust only it.
                  await remote.use({ ...step.tv, modulus });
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

function Choose({ onChoose, onCompanion, header }: { onChoose: (tv: Tv) => void; onCompanion: (device: FoundDevice, code?: string) => void; header?: boolean }) {
  const colors = useThemeColors();
  const [found, setFound] = useState<FoundDevice[]>([]);
  const [searching, setSearching] = useState(true);
  const [round, setRound] = useState(0);
  const [advanced, setAdvanced] = useState(false);
  const [send, setSend] = useState(false);
  const [manual, setManual] = useState(false);
  const [address, setAddress] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [showOthers, setShowOthers] = useState(false);
  const [note, setNote] = useState("");
  const [scanning, setScanning] = useState(false);
  const [typingCode, setTypingCode] = useState(false);
  const [typedCode, setTypedCode] = useState("");

  const screens = found.filter(isScreen);
  const others = found.filter((device) => !isScreen(device));
  const controllable = screens.filter((device) => device.capability === "full");

  const { auto } = useTv();
  const choice = manual ? null : autoChoice(auto, controllable);
  useEffect(() => {
    if (!choice) return;
    const timer = setTimeout(() => onChoose(toTv(choice)), SETTLE);
    return () => clearTimeout(timer);
  }, [choice?.host, choice?.service]);

  useEffect(() => {
    setSearching(true);
    const stop = discoverDevices(setFound);
    // The search ends on time whatever the network does; retry starts it fresh.
    const timer = setTimeout(() => {
      stop();
      setSearching(false);
    }, SEARCH_LIMIT);
    // No retry button to hunt for: while no screen stands, the search starts itself again.
    const again = setTimeout(() => setRound((value) => value + 1), SEARCH_LIMIT + 10000);
    return () => {
      stop();
      clearTimeout(timer);
      clearTimeout(again);
    };
  }, [round]);

  // One companion screen and nothing else to pick: go straight to its code, no tap needed.
  const loneCompanion = useRef<string | null>(null);
  useEffect(() => {
    if (searching || manual || choice) return;
    const companions = screens.filter((device) => device.capability === "companion");
    if (companions.length !== 1 || controllable.length) return;
    const only = companions[0];
    if (loneCompanion.current === only.host) return;
    loneCompanion.current = only.host;
    onCompanion(only);
  }, [searching, manual, choice, found]);

  const submit = () => {
    const host = parseAddress(address);
    setInvalid(!host);
    if (host) onChoose({ name: TV_NAME, host });
  };

  const companions = screens.filter((device) => device.capability === "companion");
  // The code alone is enough: it searches the network itself and picks its screen,
  // whether discovery saw it or not, and however many screens there are.
  const pairWithCode = (code: string) =>
    onCompanion(
      companions.length === 1
        ? companions[0]
        : { host: "", name: "شاشة ميديا ستار", kind: "tv", capability: "companion", port: COMPANION_PORT },
      code,
    );
  const scanned = (raw: string) => {
    setScanning(false);
    const link = parsePairLink(raw);
    if (!link) return setNote("هذا الرمز ليس رمز اتصال شاشتنا. امسح الرمز الظاهر على الشاشة نفسها.");
    onCompanion(
      { host: link.host, name: "شاشة ميديا ستار", kind: "tv", capability: "companion", port: link.port },
      link.code,
    );
  };

  const tap = (device: FoundDevice) => {
    if (device.capability === "full") return onChoose(toTv(device));
    if (device.capability === "companion") return onCompanion(device);
    if (device.capability === "web" && device.url) return void Linking.openURL(device.url);
    setNote(
      device.capability === "media"
        ? `${device.name}: شاشة تستقبل الوسائط والمشاركة، لكنها لا تقبل أزرار ريموت. للتحكم بها ثبّت هذا التطبيق عليها وافتحه، فيظهر رمز تكتبه هنا مرة واحدة.`
        : isScreen(device)
          ? `${device.name}: شاشة وجدناها على الشبكة، لكنها لا تقبل أزرار ريموت. للتحكم بها ثبّت هذا التطبيق عليها وافتحه، فيظهر رمز تكتبه هنا مرة واحدة.`
          : `${device.name}: يظهر هنا للتعرف عليه فقط، ولا يتحكم به التطبيق.`,
    );
    setSend(true);
  };

  const row = (device: FoundDevice) => (
    <Pressable
      key={device.host}
      accessibilityRole="button"
      onPress={() => tap(device)}
      className="min-h-[64px] flex-row items-center gap-item border-b-hairline border-border px-inset py-item active:bg-secondary"
    >
      <SymbolView {...symbolProps(KIND_ICON[device.kind])} size={26} tintColor={colors.primary} />
      <View className="flex-1 gap-[2px]">
        <Text className="font-heading text-[17px]">{device.name}</Text>
        <Text className="text-[13px] leading-5 text-muted-foreground">
          {device.detail ?? KIND_LABEL_FALLBACK} · {CAPABILITY_LABEL[device.capability]} · {device.host}
          {device.ports?.length ? ` · منافذ ${device.ports.join("، ")}` : ""}
        </Text>
      </View>
      {device.capability === "full" || device.capability === "companion" || device.capability === "web" ? (
        <SymbolView {...symbolProps("chevron.left")} size={18} tintColor={colors.mutedForeground} />
      ) : null}
    </Pressable>
  );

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
          {screens.map(row)}
          <View className="min-h-[64px] flex-row items-center gap-item px-inset py-item">
            {canConnect ? (
              searching ? (
                <>
                  <ActivityIndicator />
                  <Text className="flex-1 text-[15px] leading-6 text-muted-foreground">
                    {choice
                      ? "وجدنا شاشتك، وسيظهر الرمز عليها"
                      : screens.length
                        ? `وجدنا ${screens.length} شاشة، وما زلنا نبحث عن غيرها`
                        : "نبحث في شبكة البيت عن كل الشاشات والأجهزة"}
                  </Text>
                </>
              ) : (
                <Text accessibilityLiveRegion="polite" className="flex-1 text-[15px] leading-6 text-muted-foreground">
                  {controllable.length || screens.some((device) => device.capability === "companion")
                    ? `انتهى البحث: وجدنا ${screens.length} شاشة. اختر شاشتك من القائمة.`
                    : screens.length
                      ? `انتهى البحث: وجدنا ${screens.length} شاشة تستقبل الوسائط، ولا واحدة تقبل أزرار ريموت مباشرة. الحل: ثبّت هذا التطبيق على الشاشة وافتحه واختر «شاشة».`
                      : "انتهى البحث ولم نجد أي شاشة. تأكد أن الشاشة تعمل وأنها والهاتف على شبكة الواي فاي نفسها (اختلاف 2.4 و5 لا يمنعنا)، ثم أعد البحث أو امسح رمز الشاشة. إن عزل الراوتر الأجهزة عن بعضها (AP isolation) فلن يظهر شيء حتى يُعطَّل العزل."}
                </Text>
              )
            ) : (
              <>
                <SymbolView {...symbolProps("iphone")} size={26} tintColor={colors.primary} />
                <Text className="flex-1 text-[15px] leading-6 text-muted-foreground">{FAILURES.unavailable.body}</Text>
              </>
            )}
          </View>
        </View>

        {!searching && canConnect ? (
          <Button className="min-h-[52px]" onPress={() => setRound(round + 1)}>
            إعادة البحث
          </Button>
        ) : null}

        {canConnect ? (
          <View className="gap-item">
            <Button className="min-h-[52px]" onPress={() => setScanning(!scanning)}>
              {scanning ? "إغلاق الكاميرا" : "امسح رمز الشاشة"}
            </Button>
            {scanning ? <ScanCode onScan={scanned} /> : null}
            <Button variant="tinted" className="min-h-[52px]" onPress={() => setTypingCode(!typingCode)}>
              {typingCode ? "إخفاء كتابة الرمز" : "اكتب رمز الشاشة"}
            </Button>
            {typingCode ? (
              <View className="gap-item">
                <Text className="text-[15px] leading-6 text-muted-foreground">
                  الرمز ستة أرقام يعرضها التطبيق على الشاشة. نبحث عنها مباشرة في الشبكة، فلا يهم أن تكون
                  الشاشة على 2.4 والهاتف على 5.
                </Text>
                <Input
                  accessibilityLabel="رمز الشاشة"
                  value={typedCode}
                  onChangeText={(value) => {
                    const next = value.replace(/[^0-9]/g, "").slice(0, 6);
                    setTypedCode(next);
                    if (next.length === 6) pairWithCode(next);
                  }}
                  placeholder="------"
                  keyboardType="number-pad"
                  autoCorrect={false}
                  className="min-h-[64px] text-2xl"
                  style={{ direction: "ltr", textAlign: "center" }}
                />
              </View>
            ) : null}
          </View>
        ) : null}

        {note ? (
          <Text accessibilityLiveRegion="polite" className="text-[15px] leading-6 text-muted-foreground">
            {note}
          </Text>
        ) : null}

        {others.length ? (
          <View className="gap-item">
            <Button variant="tinted" className="min-h-[52px]" onPress={() => setShowOthers(!showOthers)}>
              {showOthers ? "إخفاء أجهزة الشبكة الأخرى" : `أجهزة أخرى على الشبكة (${others.length})`}
            </Button>
            {showOthers ? <View className="overflow-hidden rounded-card bg-card">{others.map(row)}</View> : null}
          </View>
        ) : null}

        <View className="gap-item">
          <Button variant="tinted" className="min-h-[52px]" onPress={() => setSend(!send)}>
            {send ? "إخفاء طريقة إرسال التطبيق إلى الشاشة" : "أرسل التطبيق نفسه إلى الشاشة"}
          </Button>
          {send ? <SendToTv /> : null}
          <Button variant="tinted" className="min-h-[52px]" onPress={() => setMode("screen")}>
            هذا الجهاز هو الشاشة
          </Button>
        </View>

        <View className="gap-item">
          <Button variant="ghost" className="min-h-[52px]" onPress={() => setAdvanced(!advanced)}>
            {advanced ? "إخفاء الخيارات المتقدمة" : "خيارات متقدمة"}
          </Button>
          {advanced ? (
            <View className="gap-item">
              {manual ? (
                <View className="gap-item">
                  <Text className="text-[15px] leading-6 text-muted-foreground">
                    عنوان الشاشة (IP) موجود في إعداداتها، عند الشبكة المتصلة. لا ينفع إلا لشاشات Google TV
                    وAndroid TV.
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
          ) : null}
        </View>
      </View>
    </>
  );
}

type CodeProps = {
  pairing: Pairing;
  onDone: (modulus: string) => void;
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
      onDone(await pairing.finish(next));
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

type CompanionCodeProps = {
  device: FoundDevice;
  initial?: string;
  onPair: (code: string) => Promise<void>;
  onCancel: () => void;
};

/** The six digits the companion app shows on the screen; typed once, then remembered. */
function CompanionCode({ device, initial, onPair, onCancel }: CompanionCodeProps) {
  const colors = useThemeColors();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const tried = useRef(false);

  const submit = async (value: string) => {
    if (value.length < 6 || busy) return;
    setBusy(true);
    setError("");
    try {
      await onPair(value);
    } catch (failure) {
      setBusy(false);
      setError(
        failure instanceof TvError && failure.reason === "wrong-code"
          ? "الرمز غير صحيح. راجعه كما يظهر على الشاشة وصحّحه."
          : "لم نصل إلى الشاشة. تأكد أن التطبيق مفتوح عليها وأنها والهاتف على شبكة الواي فاي نفسها، وأن VPN الهاتف مطفأ أو يسمح بالشبكة المحلية — فهو يحجب الشاشة. وإن عزل الراوتر الأجهزة (AP isolation) عطّل العزل.",
      );
    }
  };

  useEffect(() => {
    // Arrived by scanning the screen's QR: the code came with it.
    if (initial && !tried.current) {
      tried.current = true;
      setCode(initial);
      void submit(initial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  return (
    <Message
      title={`اكتب الرمز الظاهر على ${device.name}`}
      body="ستة أرقام يعرضها التطبيق على الشاشة. تكتبه مرة واحدة فقط، وبعدها تتصل وحدها."
    >
      <TextInput
        accessibilityLabel="رمز الاتصال"
        value={code}
        onChangeText={(value) => {
          const next = value.replace(/[^0-9٠-٩]/g, "").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) & 15)).slice(0, 6);
          setCode(next);
          setError("");
          if (next.length === 6) void submit(next);
        }}
        editable={!busy}
        autoFocus={!initial}
        keyboardType="number-pad"
        autoCorrect={false}
        placeholder="------"
        placeholderTextColor={colors.mutedForeground}
        selectionColor={colors.primary}
        className="min-h-[96px] rounded-card border border-border bg-glass text-primary"
        style={{ direction: "ltr", textAlign: "center", fontFamily: fonts.display, fontSize: 56, letterSpacing: 8 }}
      />
      {error ? (
        <Text accessibilityLiveRegion="polite" className="text-[15px] leading-6 text-destructive">
          {error}
        </Text>
      ) : null}
      {busy ? (
        <View className="flex-row items-center gap-item">
          <ActivityIndicator />
          <Text className="text-[15px] leading-6 text-muted-foreground">نبحث عن شاشتك في الشبكة ونربطها بالرمز…</Text>
        </View>
      ) : null}
      <Button variant="tinted" className="min-h-[52px]" onPress={onCancel}>
        إلغاء
      </Button>
    </Message>
  );
}
