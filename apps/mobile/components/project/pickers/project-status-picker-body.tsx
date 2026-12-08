/**
 * Pure picker body for project status — single-select over the 5
 * ProjectStatus enum values. See issue/pickers/status-picker-body.tsx for the
 * "extract body, route owns shell" rationale.
 */
import { ScrollView } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useColorScheme } from "nativewind";
import type { ProjectStatus } from "@multica/core/types";
import { SheetHeader } from "@/components/ui/sheet-header";
import { SheetGroup, SheetRow } from "@/components/ui/sheet-list";
import { ProjectStatusIcon } from "@/components/ui/project-status-icon";
import {
  PROJECT_STATUSES,
  projectStatusLabel,
} from "@/lib/project-status";
import { THEME } from "@/lib/theme";
import { useT } from "@/lib/i18n";

interface Props {
  value: ProjectStatus | string;
  onChange: (next: ProjectStatus) => void;
}

export function ProjectStatusPickerBody({ value, onChange }: Props) {
  const { colorScheme } = useColorScheme();
  const { t } = useT();
  const checkColor =
    colorScheme === "dark" ? THEME.dark.primary : THEME.light.primary;

  return (
    <>
      <SheetHeader title={t("fields.status")} />
      <ScrollView showsVerticalScrollIndicator={false}>
        <SheetGroup>
          {PROJECT_STATUSES.map((status, index) => {
            const selected = status === value;
            return (
              <SheetRow
                key={status}
                title={projectStatusLabel(status)}
                separator={index > 0}
                selected={selected}
                leading={<ProjectStatusIcon status={status} size={18} />}
                trailing={
                  selected ? (
                    <Ionicons name="checkmark" size={18} color={checkColor} />
                  ) : null
                }
                onPress={() => onChange(status)}
              />
            );
          })}
        </SheetGroup>
      </ScrollView>
    </>
  );
}
