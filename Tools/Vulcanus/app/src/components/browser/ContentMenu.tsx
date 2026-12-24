import React from 'react';
import { Box, Divider, Portal } from '@chakra-ui/react';

export type ContentMenuItem = { label: string; danger?: boolean; run: () => void } | 'divider';
export interface ContentMenuState {
  x: number;
  y: number;
  items: ContentMenuItem[];
}

/** The menu of a right click, kept inside the window. */
export function ContentMenu({ menu, onClose }: { menu: ContentMenuState; onClose: () => void }) {
  // The portal shows its content only after this component is mounted.
  const [box, setBox] = React.useState<HTMLDivElement | null>(null);
  const [place, setPlace] = React.useState({ left: menu.x, top: menu.y });
  React.useLayoutEffect(() => {
    if (!box) return;
    const { width, height } = box.getBoundingClientRect();
    setPlace({
      left: Math.max(4, Math.min(menu.x, window.innerWidth - width - 4)),
      top: Math.max(4, Math.min(menu.y, window.innerHeight - height - 4)),
    });
  }, [box, menu]);
  React.useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (!box?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [box, onClose]);
  return (
    <Portal>
      <Box ref={setBox} role="menu" position="fixed" {...place} zIndex="popover" bg="editorPanelBg" borderWidth="1px" borderColor="editorShellBorder"
        borderRadius="md" boxShadow="xl" minW="190px" maxH="calc(100vh - 8px)" overflowY="auto" py={1} onContextMenu={(event) => event.preventDefault()}>
        {menu.items.map((item, index) => item === 'divider' ? <Divider key={index} my={1} borderColor="whiteAlpha.100" /> : (
          <Box key={item.label} as="button" role="menuitem" display="block" w="full" textAlign="left" px={3} py={1} fontSize="sm"
            color={item.danger ? 'red.300' : 'editorText'} _hover={{ bg: 'editorHoverBg' }}
            onClick={() => { onClose(); item.run(); }}>
            {item.label}
          </Box>
        ))}
      </Box>
    </Portal>
  );
}
