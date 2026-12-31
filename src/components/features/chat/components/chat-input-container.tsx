import React from "react";
import { DragOver } from "../drag-over";
import { UploadedFiles } from "../uploaded-files";
import { ChatInputRow } from "./chat-input-row";
import { ChatInputActions } from "./chat-input-actions";
import { SlashCommandMenu } from "./slash-command-menu";
import { useConversationStore } from "#/stores/conversation-store";
import { cn } from "#/utils/utils";
import { SlashCommandItem } from "#/hooks/chat/use-slash-command";
import { insertTextAtCaret } from "../utils/chat-input.utils";
import { useKeyboardOffset } from "#/hooks/use-keyboard-offset";

interface ChatInputContainerProps {
  chatContainerRef: React.RefObject<HTMLDivElement | null>;
  isDragOver: boolean;
  disabled: boolean;
  canSubmit: boolean;
  hasStartedConversation?: boolean;
  isNewConversationPending?: boolean;
  showButton: boolean;
  buttonClassName: string;
  chatInputRef: React.RefObject<HTMLDivElement | null>;
  placeholder?: string;
  handleFileIconClick: (isDisabled: boolean) => void;
  handleSubmit: () => void;
  onDragOver: (e: React.DragEvent, isDisabled: boolean) => void;
  onDragLeave: (e: React.DragEvent, isDisabled: boolean) => void;
  onDrop: (e: React.DragEvent, isDisabled: boolean) => void;
  onInput: () => void;
  onPaste: (e: React.ClipboardEvent) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  isSlashMenuOpen?: boolean;
  slashItems?: SlashCommandItem[];
  slashSelectedIndex?: number;
  onSlashSelect?: (item: SlashCommandItem) => void;
}

export function ChatInputContainer({
  chatContainerRef,
  isDragOver,
  disabled,
  canSubmit,
  hasStartedConversation,
  isNewConversationPending = false,
  showButton,
  buttonClassName,
  chatInputRef,
  placeholder,
  handleFileIconClick,
  handleSubmit,
  onDragOver,
  onDragLeave,
  onDrop,
  onInput,
  onPaste,
  onKeyDown,
  onFocus,
  onBlur,
  isSlashMenuOpen = false,
  slashItems = [],
  slashSelectedIndex = 0,
  onSlashSelect,
}: ChatInputContainerProps) {
  const conversationMode = useConversationStore(
    (state) => state.conversationMode,
  );
  const keyboardOffset = useKeyboardOffset();

  return (
    <div
      className={cn(
        "composer-aurora w-full transition-[margin-bottom] duration-150 ease-out",
        conversationMode === "plan" &&
          "outline outline-2 outline-offset-2 outline-[#597FF4]",
      )}
      style={{
        marginBottom: keyboardOffset > 0 ? `${keyboardOffset}px` : undefined,
      }}
    >
      <div
        ref={chatContainerRef}
        className="bg-surface box-border content-stretch flex flex-col items-start justify-center p-4 relative rounded-[16px] w-full"
        onDragOver={(e) => onDragOver(e, disabled)}
        onDragLeave={(e) => onDragLeave(e, disabled)}
        onDrop={(e) => onDrop(e, disabled)}
      >
        {/* Drag Over UI */}
        {isDragOver && <DragOver />}

        <UploadedFiles />

        {/* Wrapper so the slash menu anchors just above the input row,
          not above the entire (possibly resized) container */}
        <div className="relative w-full">
          {isSlashMenuOpen && onSlashSelect && (
            <SlashCommandMenu
              items={slashItems}
              selectedIndex={slashSelectedIndex}
              onSelect={onSlashSelect}
            />
          )}

          <ChatInputRow
            chatInputRef={chatInputRef}
            isNewConversationPending={isNewConversationPending}
            placeholder={placeholder}
            onInput={onInput}
            onPaste={onPaste}
            onKeyDown={onKeyDown}
            onFocus={onFocus}
            onBlur={onBlur}
          />
        </div>

        <ChatInputActions
          disabled={disabled}
          canSubmit={canSubmit}
          hasStartedConversation={hasStartedConversation}
          onAddFileClick={() => handleFileIconClick(disabled)}
          showButton={showButton}
          buttonClassName={buttonClassName}
          handleSubmit={handleSubmit}
          onDictationTranscript={(text) =>
            insertTextAtCaret(chatInputRef.current, text)
          }
          isDictationDisabled={isNewConversationPending}
        />
      </div>
    </div>
  );
}
