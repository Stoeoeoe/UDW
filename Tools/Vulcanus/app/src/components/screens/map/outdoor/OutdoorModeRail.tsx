import React, { useEffect } from 'react';
import { Box, Button, Tooltip, VStack } from '@chakra-ui/react';
import { FiMousePointer, FiLayers, FiDroplet, FiMapPin } from 'react-icons/fi';
import { GiMountains, GiFlatPlatform, GiRoad } from 'react-icons/gi';
import { useEditorStore } from '../../../../store/useEditorStore';
import { activateOutdoorMode, type OutdoorMode } from './outdoorModes';

interface ModeDef {
  id: OutdoorMode;
  label: string;
  shortcut: string;
  icon: React.ElementType;
  separated?: boolean;
}

const MODES: ModeDef[] = [
  { id: 'select', label: 'Select', shortcut: 'V', icon: FiMousePointer },
  { id: 'terrace', label: 'Terrace', shortcut: 'T', icon: GiFlatPlatform, separated: true },
  { id: 'rock', label: 'Rock', shortcut: 'M', icon: GiMountains },
  { id: 'ground', label: 'Ground', shortcut: 'G', icon: FiLayers },
  { id: 'water', label: 'Water', shortcut: 'W', icon: FiDroplet, separated: true },
  { id: 'roads', label: 'Roads', shortcut: 'R', icon: GiRoad },
  { id: 'place', label: 'Place', shortcut: 'P', icon: FiMapPin, separated: true },
];

export const OutdoorModeRail: React.FC = () => {
  const mode = useEditorStore((state) => state.outdoorMode);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      const key = event.key.toUpperCase();
      const match = MODES.find((entry) => entry.shortcut === key);
      if (match) {
        event.preventDefault();
        activateOutdoorMode(match.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <VStack
      w="42px"
      flexShrink={0}
      h="full"
      py={1}
      spacing={0.5}
      bg="editorPanelBg"
      borderRight="1px"
      borderColor="editorShellBorder"
      align="center"
    >
      {MODES.map((entry) => {
        const Icon = entry.icon;
        const active = mode === entry.id;
        return (
          <React.Fragment key={entry.id}>
            {entry.separated && <Box w="28px" h="1px" bg="editorShellBorder" my={0.5} />}
            <Tooltip label={`${entry.label} (${entry.shortcut})`} placement="right" hasArrow>
              <Button
                aria-label={`${entry.label} mode`}
                aria-pressed={active}
                size="sm"
                w="40px"
                h="34px"
                p={0}
                flexDirection="column"
                gap="2px"
                variant="ghost"
                border="1px solid"
                borderColor={active ? 'teal.400' : 'transparent'}
                bg={active ? 'whiteAlpha.100' : 'transparent'}
                color={active ? 'teal.200' : 'gray.400'}
                _hover={{ bg: active ? 'whiteAlpha.200' : 'whiteAlpha.100', color: 'white' }}
                onClick={() => activateOutdoorMode(entry.id)}
              >
                <Icon size={14} />
                <Box as="span" fontSize="9px" fontWeight="semibold" lineHeight="1">
                  {entry.label}
                </Box>
              </Button>
            </Tooltip>
          </React.Fragment>
        );
      })}
    </VStack>
  );
};
