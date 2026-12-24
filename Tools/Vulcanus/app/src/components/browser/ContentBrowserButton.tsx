import { Button, Icon, Text } from '@chakra-ui/react';
import { FiChevronUp, FiFolder } from 'react-icons/fi';
import { useContentBrowserStore } from '../../store/useContentBrowserStore';

/** The collapsed content browser; a click opens it again. */
export const ContentBrowserButton = () => {
  const setOpen = useContentBrowserStore((state) => state.setOpen);
  return (
    <Button size="xs" h={5} w="full" px={1} justifyContent="flex-start" variant="ghost" title="Open (Ctrl+Space)" leftIcon={<Icon as={FiFolder} />} onClick={() => setOpen(true)}>
      Content browser <Text as="span" ml={2} color="editorMutedText">Ctrl+Space</Text>
      <Icon as={FiChevronUp} ml="auto" />
    </Button>
  );
};
