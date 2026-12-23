import React from 'react';
import { Box, Button, Code, Heading, Text, VStack } from '@chakra-ui/react';

interface ErrorBoundaryProps {
  label?: string;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Catches render/effect crashes so a broken editor tab shows a recoverable error instead of a blank window. */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[ErrorBoundary${this.props.label ? `: ${this.props.label}` : ''}]`, error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ error: null });
  };

  render(): React.ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <Box w="full" h="full" p={8} bg="editorAppBg" color="gray.100" overflow="auto">
        <VStack align="start" spacing={4} maxW="720px">
          <Heading size="sm" color="red.300">
            {this.props.label ? `${this.props.label} crashed` : 'Something went wrong'}
          </Heading>
          <Text fontSize="sm" color="gray.300">
            {error.message || 'An unexpected error occurred while rendering this view.'}
          </Text>
          {error.stack && (
            <Code
              w="full"
              p={3}
              rounded="md"
              fontSize="xs"
              whiteSpace="pre-wrap"
              bg="blackAlpha.500"
              color="gray.300"
            >
              {error.stack}
            </Code>
          )}
          <Button size="sm" colorScheme="teal" onClick={this.handleReset}>
            Retry
          </Button>
        </VStack>
      </Box>
    );
  }
}
