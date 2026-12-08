/**
 * Pure picker body for project priority — single-select over the 5
 * ProjectPriority enum values. See issue/pickers/status-picker-body.tsx for
 * the "extract body, route owns shell" rationale.
 */
import { ScrollView } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useColorScheme } from "nativewind";
import type { ProjectPriority } from "@multica/core/types";
import { SheetHeader } from "@/components/ui/sheet-header";
import { SheetGroup, SheetRow } from "@/components/ui/sheet-list";
import { ProjectPriorityIcon } from "@/components/ui/project-priority-icon";
import {
  PROJECT_PRIORITIES,
  projectPriorityLabel,
} from "@/lib/project-status";
import { THEME } from "@/lib/theme";
import { useT } from "@/lib/i18n";

interface Props {
  value: ProjectPriority | string;
  onChange: (next: ProjectPriority) => void;
}

export function ProjectPriorityPickerBody({ value, onChange }: Props) {
  const { colorScheme } = useColorScheme();
  const { t } = useT();
  const checkColor =
    colorScheme === "dark" ? THEME.dark.primary : THEME.light.primary;

  return (
    <>
      <SheetHeader title={t("fields.priority")} />
      <ScrollView showsVerticalScrollIndicator={false}>
        <SheetGroup>
          {PROJECT_PRIORITIES.map((priority, index) => {
            const selected = priority === value;
            return (
              <SheetRow
                key={priority}
                title={projectPriorityLabel(priority)}
                separator={index > 0}
                selected={selected}
                leading={<ProjectPriorityIcon priority={priority} size={18} />}
                trailing={
                  selected ? (
                    <Ionicons name="checkmark" size={18} color={checkColor} />
                  ) : null
                }
                onPress={() => onChange(priority)}
              />
            );
          })}
        </SheetGroup>
      </ScrollView>
    </>
  );
}
