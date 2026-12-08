/**
 * Pure picker body for issue status — single-select over the workspace's
 * status catalog. No shell, no modal — the caller (a formSheet route screen, or
 * any embedding surface) renders it inside whatever container it needs.
 *
 * Split from the old `status-picker-sheet.tsx` so the same row UI can serve
 * both the issue-detail route (`issue/[id]/picker/status.tsx`, which writes
 * via useUpdateIssue) and the new-issue draft route
 * (`new-issue-picker/status.tsx`, which writes via useNewIssueDraftStore).
 *
 * Options come from `statusOptions()` — the same list the status filter reads,
 * so a status offered in one and missing from the other can't happen (that is
 * how an issue becomes unfindable). Until the catalog lands, or against a
 * backend that predates it, that list is exactly the 7 built-ins this picker
 * always offered. (MUL-6243)
 */
import { ScrollView } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useColorScheme } from "nativewind";
import type { IssueStatus } from "@multica/core/types";
import { SheetHeader } from "@/components/ui/sheet-header";
import { SheetGroup, SheetRow } from "@/components/ui/sheet-list";
import { StatusIcon } from "@/components/ui/status-icon";
import { statusOptions } from "@/lib/issue-status";
import { useIssueStatuses } from "@/lib/use-issue-statuses";
import { THEME } from "@/lib/theme";
import { useT } from "@/lib/i18n";

interface Props {
  value: IssueStatus;
  onChange: (next: IssueStatus) => void;
}

export function StatusPickerBody({ value, onChange }: Props) {
  const { colorScheme } = useColorScheme();
  const checkColor =
    colorScheme === "dark" ? THEME.dark.primary : THEME.light.primary;
  const catalog = useIssueStatuses();
  const { t } = useT("issues");
  const options = statusOptions(catalog);

  return (
    <>
      <SheetHeader title={t("filters.status")} />
      <ScrollView showsVerticalScrollIndicator={false}>
        <SheetGroup>
          {options.map((option, index) => {
            const selected = option.key === value;
            return (
              <SheetRow
                key={option.key}
                title={catalog.labelOf(option.key)}
                separator={index > 0}
                selected={selected}
                leading={
                  <StatusIcon
                    status={option.key}
                    category={option.category}
                    icon={option.icon}
                    color={option.color}
                    size={18}
                  />
                }
                trailing={
                  selected ? (
                    <Ionicons name="checkmark" size={18} color={checkColor} />
                  ) : null
                }
                onPress={() => onChange(option.key)}
              />
            );
          })}
        </SheetGroup>
      </ScrollView>
    </>
  );
}
