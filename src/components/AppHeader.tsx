import { ActionIcon, Menu, Select, Text, TextInput, Tooltip } from '@mantine/core';
import {
  IconCheck,
  IconCommand,
  IconDots,
  IconLayoutSidebarRight,
  IconMoon,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSun,
  IconX,
} from '@tabler/icons-react';
import { useAppStore } from '@/stores/app-store';
import { DEFAULT_UI_THEME_ID, partnerThemeId, useUiTheme } from '@/themes';
import type { FilterMode } from '@/lib/types';
import { modKeyLabel } from '@/lib/format';
import { useI18n, type MessageId } from '@/lib/i18n';
import { TerminalIcon } from '@/components/TerminalIcon';

const messages = {
  allPaths: 'appHeader.allPaths',
  repositories: 'appHeader.repositories',
  withChanges: 'appHeader.withChanges',
  needsAttention: 'appHeader.needsAttention',
  workspaceControlsRegion: 'appHeader.workspaceControlsRegion',
  findPlaceholder: 'appHeader.findPlaceholder',
  filterTreeAria: 'appHeader.filterTreeAria',
  clearFilterAria: 'appHeader.clearFilterAria',
  filterByKindAria: 'appHeader.filterByKindAria',
  rescanRoot: 'appHeader.rescanRoot',
  hideTerminal: 'appHeader.hideTerminal',
  showTerminal: 'appHeader.showTerminal',
  addRootForTerminal: 'appHeader.addRootForTerminal',
  toggleTerminalAria: 'appHeader.toggleTerminalAria',
  hideDetails: 'appHeader.hideDetails',
  showDetails: 'appHeader.showDetails',
  toggleDetailsAria: 'appHeader.toggleDetailsAria',
  commandPaletteAria: 'appHeader.commandPaletteAria',
  switchToLightTheme: 'appHeader.switchToLightTheme',
  switchToDarkTheme: 'appHeader.switchToDarkTheme',
  switchSchemeAria: 'appHeader.switchSchemeAria',
  settings: 'appHeader.settings',
  moreActionsAria: 'appHeader.moreActionsAria',
  commandPaletteItem: 'appHeader.commandPaletteItem',
  switchToSchemeTheme: 'appHeader.switchToSchemeTheme',
  lightScheme: 'appHeader.lightScheme',
  darkScheme: 'appHeader.darkScheme',
  filterPathsLabel: 'appHeader.filterPathsLabel',
} satisfies Record<string, MessageId>;

const FILTERS: { value: FilterMode; label: MessageId }[] = [
  { value: 'all', label: messages.allPaths },
  { value: 'repositories', label: messages.repositories },
  { value: 'dirty', label: messages.withChanges },
  { value: 'broken', label: messages.needsAttention },
];

export function AppHeader({ onOpenSpotlight }: { onOpenSpotlight: () => void }) {
  const search = useAppStore((state) => state.search);
  const setSearch = useAppStore((state) => state.setSearch);
  const filter = useAppStore((state) => state.filter);
  const setFilter = useAppStore((state) => state.setFilter);
  const scanning = useAppStore((state) => state.scanning);
  const scanActive = useAppStore((state) => state.scanActive);
  const prefs = useAppStore((state) => state.prefs);
  const savePreferences = useAppStore((state) => state.savePreferences);
  const detailOpen = useAppStore((state) => state.detailOpen);
  const toggleDetail = useAppStore((state) => state.toggleDetail);
  const openSettings = useAppStore((state) => state.openSettings);
  const terminalOpen = useAppStore((state) => state.terminalOpen);
  const terminalAvailable = useAppStore((state) => state.activeRootId !== null);
  const toggleTerminal = useAppStore((state) => state.toggleTerminal);
  const uiTheme = useUiTheme();
  const { t } = useI18n();

  const toggleTheme = () => {
    if (!prefs) return;
    const next = partnerThemeId(prefs.uiTheme ?? DEFAULT_UI_THEME_ID, uiTheme.type);
    if (next !== prefs.uiTheme) void savePreferences({ ...prefs, uiTheme: next }, false);
  };

  const terminalTooltip = !terminalAvailable
    ? t(messages.addRootForTerminal)
    : terminalOpen
      ? t(messages.hideTerminal, { mod: modKeyLabel() })
      : t(messages.showTerminal, { mod: modKeyLabel() });

  return (
    <div className="dd-header">
      <div
        className="dd-header-inner"
        role="region"
        aria-label={t(messages.workspaceControlsRegion)}
      >
        <div className="dd-brand">
          <img
            src="/icon.png"
            alt=""
            width={20}
            height={20}
            className="dd-brand-mark"
            draggable={false}
          />
          <Text className="dd-brand-text">RoamDir</Text>
        </div>
        <TextInput
          size="xs"
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
          placeholder={t(messages.findPlaceholder)}
          aria-label={t(messages.filterTreeAria)}
          leftSection={<IconSearch size={13} />}
          rightSectionPointerEvents="all"
          rightSection={
            search ? (
              <ActionIcon
                size={18}
                aria-label={t(messages.clearFilterAria)}
                onClick={() => setSearch('')}
              >
                <IconX size={11} />
              </ActionIcon>
            ) : null
          }
          className="dd-path-search"
        />
        <Select
          size="xs"
          value={filter}
          onChange={(value) => setFilter((value as FilterMode) ?? 'all')}
          data={FILTERS.map((item) => ({ value: item.value, label: t(item.label) }))}
          allowDeselect={false}
          aria-label={t(messages.filterByKindAria)}
          comboboxProps={{ withinPortal: true }}
          className="dd-kind-filter"
        />
        <div className="dd-workspace-actions">
          <Tooltip label={t(messages.rescanRoot)} position="bottom">
            <ActionIcon
              size={26}
              variant="subtle"
              aria-label={t(messages.rescanRoot)}
              onClick={() => void scanActive()}
              disabled={scanning || !terminalAvailable}
            >
              <IconRefresh size={14} className={scanning ? 'dd-spin' : undefined} />
            </ActionIcon>
          </Tooltip>
          <span className="dd-toolbar-divider" aria-hidden="true" />
          <Tooltip label={terminalTooltip} position="bottom">
            <ActionIcon
              size={26}
              variant={terminalOpen ? 'light' : 'subtle'}
              color={terminalOpen ? undefined : 'gray'}
              aria-label={t(messages.toggleTerminalAria)}
              aria-pressed={terminalOpen}
              onClick={toggleTerminal}
              disabled={!terminalAvailable}
            >
              <TerminalIcon size={15} />
            </ActionIcon>
          </Tooltip>
          <Tooltip
            label={t(detailOpen ? messages.hideDetails : messages.showDetails)}
            position="bottom"
          >
            <ActionIcon
              size={26}
              variant={detailOpen ? 'light' : 'subtle'}
              color={detailOpen ? undefined : 'gray'}
              aria-label={t(messages.toggleDetailsAria)}
              aria-pressed={detailOpen}
              onClick={toggleDetail}
            >
              <IconLayoutSidebarRight size={15} />
            </ActionIcon>
          </Tooltip>
        </div>
        <div className="dd-header-utilities">
          <Tooltip label={t(messages.commandPaletteItem, { mod: modKeyLabel() })} position="bottom">
            <button
              type="button"
              className="dd-command-trigger"
              onClick={onOpenSpotlight}
              aria-label={t(messages.commandPaletteAria)}
            >
              <IconCommand size={14} />
            </button>
          </Tooltip>
          <Tooltip
            position="bottom"
            label={
              uiTheme.type === 'dark'
                ? t(messages.switchToLightTheme)
                : t(messages.switchToDarkTheme)
            }
          >
            <ActionIcon
              size={26}
              variant="subtle"
              aria-label={t(messages.switchSchemeAria)}
              onClick={toggleTheme}
            >
              {uiTheme.type === 'dark' ? <IconSun size={15} /> : <IconMoon size={15} />}
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t(messages.settings)} position="bottom">
            <ActionIcon
              size={26}
              variant="subtle"
              aria-label={t(messages.settings)}
              onClick={openSettings}
            >
              <IconSettings size={15} />
            </ActionIcon>
          </Tooltip>
        </div>
        <Menu position="bottom-end" withinPortal width={228}>
          <Menu.Target>
            <ActionIcon
              className="dd-header-overflow"
              size={26}
              variant="subtle"
              aria-label={t(messages.moreActionsAria)}
            >
              <IconDots size={15} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconCommand size={14} />} onClick={onOpenSpotlight}>
              {t(messages.commandPaletteItem, { mod: modKeyLabel() })}
            </Menu.Item>
            <Menu.Item
              leftSection={uiTheme.type === 'dark' ? <IconSun size={14} /> : <IconMoon size={14} />}
              onClick={toggleTheme}
            >
              {t(messages.switchToSchemeTheme, {
                scheme: t(uiTheme.type === 'dark' ? messages.lightScheme : messages.darkScheme),
              })}
            </Menu.Item>
            <Menu.Item leftSection={<IconSettings size={14} />} onClick={openSettings}>
              {t(messages.settings)}
            </Menu.Item>
            <Menu.Divider />
            <Menu.Label>{t(messages.filterPathsLabel)}</Menu.Label>
            {FILTERS.map((item) => (
              <Menu.Item
                key={item.value}
                leftSection={filter === item.value ? <IconCheck size={14} /> : undefined}
                onClick={() => setFilter(item.value)}
              >
                {t(item.label)}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      </div>
    </div>
  );
}
