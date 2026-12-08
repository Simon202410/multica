/**
 * Pure picker body for issue priority — single-select over the 5 priority
 * values. See status-picker-body.tsx for the "extract body, route owns shell"
 * rationale.
 */
import { ScrollView } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useColorScheme } from "nativewind";
import type { IssuePriority } from "@multica/core/types";
import { SheetHeader } from "@/components/ui/sheet-header";
import { SheetGroup, SheetRow } from "@/components/ui/sheet-list";
import { PriorityIcon } from "@/components/ui/priority-icon";
import { PRIORITY_LABEL } from "@/lib/issue-status";
import { THEME } from "@/lib/theme";
import { useT } from "@/lib/i18n";

// Display order: severity descending (urgent → none).
const PRIORITY_OPTIONS: IssuePriority[] = [
  "urgent",
  "high",
  "medium",
  "low",
  "none",
];

interface Props {
  value: IssuePriority;
  onChange: (next: IssuePriority) => void;
}

export function PriorityPickerBody({ value, onChange }: Props) {
  const { colorScheme } = useColorScheme();
  const { t } = useT("issues");
  const checkColor =
    colorScheme === "dark" ? THEME.dark.primary : THEME.light.primary;

  return (
    <>
      <SheetHeader title={t("filters.priority")} />
      <ScrollView showsVerticalScrollIndicator={false}>
        <SheetGroup>
          {PRIORITY_OPTIONS.map((v, index) => {
            const selected = v === value;
            return (
              <SheetRow
                key={v}
                title={t(PRIORITY_LABEL[v])}
                separator={index > 0}
                selected={selected}
                leading={<PriorityIcon priority={v} size={16} />}
                trailing={
                  selected ? (
                    <Ionicons name="checkmark" size={18} color={checkColor} />
                  ) : null
                }
                onPress={() => onChange(v)}
              />
            );
          })}
        </SheetGroup>
      </ScrollView>
    </>
  );
}
