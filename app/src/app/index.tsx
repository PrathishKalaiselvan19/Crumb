import { FadeIn } from "@/components/fade-in";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { colors } from "@/lib/theme";
import { Camera } from "lucide-react-native";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export default function Home() {
  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="flex-1 justify-center px-6">
        <FadeIn>
          <Text variant="display">Crumb</Text>
          <Text variant="lead" className="mt-2 text-accent">
            Every crumb counts.
          </Text>
        </FadeIn>

        <FadeIn delay={150} className="mt-10">
          <Card className="flex-row items-center gap-4">
            <View className="h-12 w-12 items-center justify-center rounded-full bg-background">
              <Camera color={colors.accent} size={22} strokeWidth={1.75} />
            </View>
            <View className="flex-1">
              <CardTitle>Coming soon</CardTitle>
              <CardDescription className="mt-1">
                Photograph food before it is binned, and see what it cost.
              </CardDescription>
            </View>
          </Card>
        </FadeIn>
      </View>
    </SafeAreaView>
  );
}
