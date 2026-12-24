import React from 'react';
import {
  Box, Button, Checkbox, HStack, Icon, Input, Popover, PopoverBody, PopoverContent, PopoverTrigger, Portal, Text, VStack,
} from '@chakra-ui/react';
import { FiChevronDown } from 'react-icons/fi';

export interface FilterOption<T extends string> {
  value: T;
  label: string;
  count: number;
}

/** A button listing choices to filter by, with their counts; several can be on at once. */
export function FilterMenu<T extends string>({ label, options, selected, onChange }: {
  label: string;
  options: FilterOption<T>[];
  selected: T[];
  onChange: (selected: T[]) => void;
}) {
  const [query, setQuery] = React.useState('');
  const input = React.useRef<HTMLInputElement>(null);
  const shown = options.filter((option) => option.label.toLowerCase().includes(query.trim().toLowerCase()));
  const names = selected.map((value) => options.find((option) => option.value === value)?.label ?? value);
  return (
    <Popover isLazy placement="top-end" initialFocusRef={input} onOpen={() => setQuery('')}>
      <PopoverTrigger>
        <Button size="xs" flexShrink={0} variant="outline" colorScheme={selected.length ? 'blue' : undefined}
          borderColor={selected.length ? undefined : 'editorFieldBorderHover'}
          rightIcon={<Icon as={FiChevronDown} />}>
          <Text maxW="160px" noOfLines={1}>{selected.length ? `${label}: ${names.join(', ')}` : label}</Text>
        </Button>
      </PopoverTrigger>
      <Portal>
        <PopoverContent w="240px" bg="editorPanelBg" borderColor="editorFieldBorderHover" boxShadow="2xl">
          <PopoverBody p={2}>
            <HStack mb={2}>
              <Input ref={input} size="xs" aria-label={`Find a ${label.toLowerCase()}`} placeholder={`Find a ${label.toLowerCase()}`}
                value={query} onChange={(event) => setQuery(event.target.value)} />
              <Button size="xs" variant="ghost" isDisabled={!selected.length} onClick={() => onChange([])}>Clear</Button>
            </HStack>
            <VStack align="stretch" spacing={0} maxH="260px" overflowY="auto">
              {shown.map((option) => (
                <Checkbox key={option.value} size="sm" px={1} py={0.5} isChecked={selected.includes(option.value)}
                  onChange={(event) => onChange(event.target.checked
                    ? [...selected, option.value] : selected.filter((value) => value !== option.value))}>
                  {option.label}
                  <Box as="span" ml={2} fontSize="xs" color="editorMutedText">{option.count}</Box>
                </Checkbox>
              ))}
              {!shown.length && <Text fontSize="xs" color="editorMutedText" p={1}>Nothing matches</Text>}
            </VStack>
          </PopoverBody>
        </PopoverContent>
      </Portal>
    </Popover>
  );
}
