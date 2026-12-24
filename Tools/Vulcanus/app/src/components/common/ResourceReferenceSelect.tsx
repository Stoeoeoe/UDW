import React from 'react';
import {
  Box,
  Button,
  HStack,
  Icon,
  Input,
  Popover,
  PopoverBody,
  PopoverContent,
  PopoverTrigger,
  Portal,
  Text,
  useDisclosure,
} from '@chakra-ui/react';
import { FiChevronDown } from 'react-icons/fi';
import { useResourceCatalog } from '../../hooks/ResourceCatalog';
import {
  searchCommandPaletteResources,
  type CommandPaletteResource,
} from '../../lib/workspaceCommandPalette';
import type { EditorResourceTypeId } from '../../types/editorResource';
import { documentPresentation } from '../workspace/documentPresentation';
import { ResourceThumbnail } from '../thumbnails/ResourceThumbnail';
import { OpenResourceButton } from '../workspace/OpenResourceButton';

interface ResourceReferenceSelectProps {
  type: EditorResourceTypeId;
  value: string;
  onChange: (id: string) => void;
  'aria-label': string;
  /** What an empty field means. */
  emptyLabel?: string;
  /** Leaves out the empty choice, for a reference that must be set. */
  required?: boolean;
  /** Which resources of the type may be chosen; all of them by default. */
  accepts?: (id: string) => boolean;
  isInvalid?: boolean;
}

/**
 * The field for a reference to another resource: search and pick one, open it, or show it in the content browser. A value that
 * no longer exists is kept visible.
 */
export const ResourceReferenceSelect: React.FC<ResourceReferenceSelectProps> = ({
  type,
  value,
  onChange,
  'aria-label': label,
  emptyLabel = 'None',
  required = false,
  accepts,
  isInvalid = false,
}) => {
  const { resourceMap } = useResourceCatalog();
  const { isOpen, onOpen, onClose } = useDisclosure();
  const search = React.useRef<HTMLInputElement>(null);
  const current = value ? resourceMap.get(`${type}:${value}`) : undefined;
  const missing = Boolean(value) && !current;
  return (
    <HStack spacing={1} flex={1} minW={0}>
      <Popover
        isLazy
        isOpen={isOpen}
        onOpen={onOpen}
        onClose={onClose}
        initialFocusRef={search}
        placement="bottom-start"
      >
        <PopoverTrigger>
          <Button
            size="xs"
            variant="outline"
            aria-label={label}
            title={value || undefined}
            flex={1}
            minW={0}
            px={2}
            fontWeight="normal"
            justifyContent="flex-start"
            borderColor={missing || isInvalid ? 'red.400' : undefined}
            leftIcon={<Icon as={documentPresentation[type].icon} color="editorMutedText" />}
            rightIcon={<Icon as={FiChevronDown} color="editorMutedText" />}
          >
            <Text as="span" flex={1} textAlign="left" isTruncated>
              {current?.label ?? (value ? `Missing: ${value}` : emptyLabel)}
            </Text>
          </Button>
        </PopoverTrigger>
        <Portal>
          <PopoverContent w="320px" zIndex="popover">
            <PopoverBody p={2}>
              <ResourceChoices
                type={type}
                value={value}
                label={label}
                emptyLabel={required ? null : emptyLabel}
                accepts={accepts}
                search={search}
                onChoose={(id) => {
                  onClose();
                  if (id !== value) onChange(id);
                }}
              />
            </PopoverBody>
          </PopoverContent>
        </Portal>
      </Popover>
      <OpenResourceButton
        resource={value ? { type, id: value } : null}
        label={`Open ${label.toLowerCase()}`}
      />
    </HStack>
  );
};

const ResourceChoices: React.FC<{
  type: EditorResourceTypeId;
  value: string;
  label: string;
  emptyLabel: string | null;
  accepts?: (id: string) => boolean;
  search: React.RefObject<HTMLInputElement>;
  onChoose: (id: string) => void;
}> = ({ type, value, label, emptyLabel, accepts, search, onChoose }) => {
  const { resources } = useResourceCatalog();
  const [query, setQuery] = React.useState('');
  const matches = React.useMemo(() => {
    const idOf = (resource: CommandPaletteResource) => resource.key.slice(type.length + 1);
    const candidates = resources.filter(
      (resource) => resource.type === type && (accepts?.(idOf(resource)) ?? true),
    );
    // Search falls back to IDs, which the names leave out.
    const named = searchCommandPaletteResources(candidates, query, 'all').map(
      ({ resource }) => resource,
    );
    const term = query.trim().toLowerCase();
    const byId = term
      ? candidates.filter((resource) => !named.includes(resource) && idOf(resource).includes(term))
      : [];
    return [...named, ...byId].map((resource) => ({ id: idOf(resource), name: resource.label }));
  }, [accepts, query, resources, type]);
  const choices =
    emptyLabel !== null && !query.trim() ? [{ id: '', name: emptyLabel }, ...matches] : matches;
  // Enter straight after opening keeps the current choice.
  const [highlighted, setHighlighted] = React.useState(() =>
    Math.max(0, choices.findIndex(({ id }) => id === value)),
  );
  const active = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => active.current?.scrollIntoView({ block: 'nearest' }), [highlighted]);
  return (
    <>
      <Input
        ref={search}
        size="xs"
        aria-label={`Search ${label.toLowerCase()}`}
        placeholder="Search…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setHighlighted(0);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const next = highlighted + (event.key === 'ArrowDown' ? 1 : -1);
            setHighlighted(Math.max(0, Math.min(choices.length - 1, next)));
          } else if (event.key === 'Enter') {
            event.preventDefault();
            if (choices[highlighted]) onChoose(choices[highlighted].id);
          }
        }}
      />
      <Box role="listbox" aria-label={label} maxH="280px" overflowY="auto" mt={2}>
        {choices.map(({ id, name }, index) => (
          <Button
            key={id}
            ref={index === highlighted ? active : undefined}
            role="option"
            aria-selected={id === value}
            size="xs"
            variant="ghost"
            w="full"
            px={2}
            fontWeight={id === value ? 'semibold' : 'normal'}
            justifyContent="flex-start"
            bg={index === highlighted ? 'editorHoverBg' : undefined}
            onClick={() => onChoose(id)}
            h="30px"
            gap={2}
          >
            {id && <ResourceThumbnail type={type} id={id} size={24} />}
            <Text as="span" isTruncated>
              {name}
            </Text>
            <Text as="span" fontFamily="mono" color="editorMutedText" isTruncated>
              {id}
            </Text>
          </Button>
        ))}
        {choices.length === 0 && (
          <Text fontSize="xs" color="editorMutedText" px={2} py={1}>
            Nothing found.
          </Text>
        )}
      </Box>
    </>
  );
};
