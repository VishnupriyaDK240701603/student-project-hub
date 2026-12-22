"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  getMessagesAction,
  sendMessageAction,
  editMessageAction,
  deleteMessageAction,
  toggleReactionAction,
  type MessageWithSender,
  type ReactionWithUser,
} from "@/server/actions/chat";
import { askRoomAiAction } from "@/server/actions/ai";
import { PlanCard } from "@/components/ai/PlanCard";
import type { AiPlanProposal } from "@/lib/ai/plan-schema";
import { MessageBubble } from "./MessageBubble";
import { MessageInput } from "./MessageInput";
import { Skeleton, useToast } from "@/components/ui";
import type { Message, Profile, Reaction, RoomMember } from "@/types/database.types";

interface ChatTabProps {
  roomId: string;
  currentUserId: string;
  members: (RoomMember & { profiles: Profile | null })[];
  isLead?: boolean;
}

export const ChatTab: React.FC<ChatTabProps> = ({
  roomId,
  currentUserId,
  members,
  isLead,
}) => {
  const { showToast } = useToast();
  const [messages, setMessages] = useState<MessageWithSender[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [replyTo, setReplyTo] = useState<MessageWithSender | null>(null);
  const [editingMessage, setEditingMessage] = useState<MessageWithSender | null>(null);

  // AI assistant state
  const [isAiThinking, setIsAiThinking] = useState(false);
  const [activeAiPlan, setActiveAiPlan] = useState<AiPlanProposal | null>(null);

  const currentMember = members.find((m) => m.user_id === currentUserId);
  const canEditTasks = isLead || !!currentMember?.can_edit_tasks;

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isInitialLoad = useRef(true);

  const activeMembers = useMemo(
    () => members.filter((m) => m.status === "active"),
    [members],
  );

  // Scroll to bottom helper
  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  }, []);

  // Fetch initial messages
  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      const res = await getMessagesAction(roomId);
      if (!cancelled && res.success && res.data) {
        setMessages(res.data.messages);
        setHasMore(res.data.hasMore);
      }
      setLoading(false);
      isInitialLoad.current = false;
    }

    load();
    return () => { cancelled = true; };
  }, [roomId]);

  // Scroll to bottom on initial load and new messages
  useEffect(() => {
    if (!loading && messages.length > 0) {
      scrollToBottom(isInitialLoad.current ? "instant" : "smooth");
    }
  }, [loading, messages.length, scrollToBottom]);

  // Subscribe to realtime messages
  useEffect(() => {
    const supabase = createClient();

    const channel = supabase
      .channel(`room-chat-${roomId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          const incoming = payload.new as Message;
          if (!incoming.id || incoming.room_id !== roomId) return;
          const sender = activeMembers.find((member) => member.user_id === incoming.sender_id);
          const message: MessageWithSender = {
            ...incoming,
            profiles: sender?.profiles
              ? { display_name: sender.profiles.display_name, department: sender.profiles.department }
              : null,
            reactions: [],
            mentions: [],
          };
          setMessages((prev) => {
            if (prev.some((item) => item.id === message.id)) return prev;
            return [...prev, message];
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "messages",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          const updated = payload.new as {
            id: string;
            content?: string;
            is_edited?: boolean;
            is_deleted?: boolean;
          };
          setMessages((prev) =>
            prev.map((m) =>
              m.id === updated.id
                ? {
                    ...m,
                    content: updated.content !== undefined ? updated.content : m.content,
                    is_edited: updated.is_edited !== undefined ? updated.is_edited : m.is_edited,
                    is_deleted: updated.is_deleted !== undefined ? updated.is_deleted : m.is_deleted,
                  }
                : m,
            ),
          );
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "reactions",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          const change = payload as unknown as {
            eventType: "INSERT" | "UPDATE" | "DELETE";
            new: Partial<Reaction>;
            old: Partial<Reaction>;
          };
          if (change.eventType === "DELETE") {
            if (!change.old.id) return;
            setMessages((prev) => prev.map((message) => ({
              ...message,
              reactions: message.reactions.filter((reaction) => reaction.id !== change.old.id),
            })));
            return;
          }

          const row = change.new;
          if (!row.id || !row.message_id) return;
          const reactor = activeMembers.find((member) => member.user_id === row.user_id);
          const reaction = {
            ...row,
            profiles: reactor?.profiles ? { display_name: reactor.profiles.display_name } : null,
          } as ReactionWithUser;
          setMessages((prev) => prev.map((message) => {
            if (message.id !== row.message_id) return message;
            if (change.eventType === "UPDATE") {
              return {
                ...message,
                reactions: message.reactions.map((item) => item.id === reaction.id ? reaction : item),
              };
            }
            if (message.reactions.some((item) => item.id === reaction.id)) return message;
            return { ...message, reactions: [...message.reactions, reaction] };
          }));
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [activeMembers, roomId]);

  // Load older messages
  const loadMore = useCallback(async () => {
    if (!hasMore || loadingMore || messages.length === 0) return;
    setLoadingMore(true);

    const oldestMsg = messages[0];
    const res = await getMessagesAction(roomId, oldestMsg.created_at);
    if (res.success && res.data) {
      setMessages((prev) => [...res.data!.messages, ...prev]);
      setHasMore(res.data.hasMore);
    }
    setLoadingMore(false);
  }, [hasMore, loadingMore, messages, roomId]);

  // Handle sending a message
  const handleSend = useCallback(
    async (content: string) => {
      const res = await sendMessageAction(
        roomId,
        content,
        replyTo?.id || null,
      );
      if (res.success) {
        setReplyTo(null);
        // Optimistic: the realtime subscription will add the message
        if (res.data?.message) {
          const senderMember = activeMembers.find((m) => m.user_id === currentUserId);
          const optimisticMsg: MessageWithSender = {
            ...res.data.message,
            profiles: senderMember?.profiles
              ? { display_name: senderMember.profiles.display_name, department: senderMember.profiles.department }
              : null,
            reactions: [],
            mentions: [],
          };
          setMessages((prev) => {
            if (prev.find((m) => m.id === optimisticMsg.id)) return prev;
            return [...prev, optimisticMsg];
          });
        }

        // Trigger @ai query if mentioned in message
        if (content.toLowerCase().includes("@ai")) {
          setIsAiThinking(true);
          const queryWithoutTag = content.replace(/@\[ai\]\([^)]+\)|@ai/gi, "").trim();

          void askRoomAiAction(roomId, queryWithoutTag || content).then((aiRes) => {
            setIsAiThinking(false);
            if (aiRes.success && aiRes.data) {
              const aiMsg: MessageWithSender = {
                id: `ai-${Date.now()}`,
                room_id: roomId,
                sender_id: "ai-assistant",
                content: aiRes.data.cleanText,
                reply_to_id: res.data?.message?.id || null,
                parent_message_id: res.data?.message?.id || null,
                metadata: {},
                is_edited: false,
                is_deleted: false,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                profiles: { display_name: "AI Project Assistant", department: "Assistant" },
                reactions: [],
                mentions: [],
              };
              setMessages((prev) => [...prev, aiMsg]);

              if (aiRes.data.isPlan && aiRes.data.plan) {
                setActiveAiPlan(aiRes.data.plan);
              }
            } else if (aiRes.error) {
              const aiErrMsg: MessageWithSender = {
                id: `ai-err-${Date.now()}`,
                room_id: roomId,
                sender_id: "ai-assistant",
                content: `⚠️ ${aiRes.error}`,
                reply_to_id: res.data?.message?.id || null,
                parent_message_id: res.data?.message?.id || null,
                metadata: {},
                is_edited: false,
                is_deleted: false,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                profiles: { display_name: "AI Project Assistant", department: "Assistant" },
                reactions: [],
                mentions: [],
              };
              setMessages((prev) => [...prev, aiErrMsg]);
            }
          }).catch(() => {
            const aiErrMsg: MessageWithSender = {
              id: `ai-err-${Date.now()}`,
              room_id: roomId,
              sender_id: "ai-assistant",
              content: "The AI assistant could not complete that request. Please try again.",
              reply_to_id: res.data?.message?.id || null,
              parent_message_id: res.data?.message?.id || null,
              metadata: {},
              is_edited: false,
              is_deleted: false,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              profiles: { display_name: "AI Project Assistant", department: "Assistant" },
              reactions: [],
              mentions: [],
            };
            setMessages((prev) => [...prev, aiErrMsg]);
          }).finally(() => setIsAiThinking(false));
        }
      }
      return res;
    },
    [roomId, replyTo, activeMembers, currentUserId],
  );

  // Handle editing a message
  const handleEdit = useCallback(
    async (content: string) => {
      if (!editingMessage) return { success: false, error: "No message to edit." };
      const res = await editMessageAction(editingMessage.id, content);
      if (res.success) {
        setEditingMessage(null);
        // Update in place
        if (res.data?.message) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === res.data!.message.id
                ? { ...m, content: res.data!.message.content, is_edited: true }
                : m,
            ),
          );
        }
      }
      return res;
    },
    [editingMessage],
  );

  // Handle deleting a message
  const handleDelete = useCallback(
    async (messageId: string) => {
      const res = await deleteMessageAction(messageId);
      if (res.success) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId ? { ...m, content: "", is_deleted: true, reactions: [], mentions: [] } : m,
          ),
        );
      }
    },
    [],
  );

  // Handle toggling a reaction
  const handleReaction = useCallback(
    async (messageId: string, emoji: string) => {
      const result = await toggleReactionAction(messageId, emoji);
      const data = result.data;
      if (!result.success || !data) {
        showToast({
          type: "error",
          title: "Reaction failed",
          description: result.error || "Could not update your reaction.",
        });
        return;
      }

      if (data.added && data.reaction) {
        const member = activeMembers.find((item) => item.user_id === data.reaction?.user_id);
        const reaction: ReactionWithUser = {
          ...data.reaction,
          profiles: member?.profiles ? { display_name: member.profiles.display_name } : null,
        };
        setMessages((prev) =>
          prev.map((message) =>
            message.id === messageId &&
            !message.reactions.some((item) => item.id === reaction.id)
              ? { ...message, reactions: [...message.reactions, reaction] }
              : message,
          ),
        );
      } else if (data.reactionId) {
        setMessages((prev) =>
          prev.map((message) => ({
            ...message,
            reactions: message.reactions.filter((item) => item.id !== data.reactionId),
          })),
        );
      }
    },
    [activeMembers, showToast],
  );

  if (loading) {
    return (
      <div className="space-y-4 p-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className={`flex gap-3 ${i % 2 === 0 ? "" : "flex-row-reverse"}`}>
            <Skeleton className="w-8 h-8 rounded-full shrink-0" />
            <div className="space-y-1.5 flex-1 max-w-[70%]">
              <Skeleton className="h-3 w-20" />
              <Skeleton className={`h-12 rounded-xl ${i % 2 === 0 ? "rounded-tl-sm" : "rounded-tr-sm"}`} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[calc(100vh-280px)] min-h-[400px] border border-border rounded-2xl bg-card/60 backdrop-blur-md overflow-hidden shadow-sm">
      {/* Messages area */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto p-4 space-y-2"
      >
        {/* Load more button */}
        {hasMore && (
          <div className="text-center pb-3">
            <button
              onClick={loadMore}
              disabled={loadingMore}
              className="text-xs font-semibold text-accent hover:underline transition-colors disabled:opacity-50"
            >
              {loadingMore ? "Loading..." : "↑ Load older messages"}
            </button>
          </div>
        )}

        {messages.length === 0 && !loading && (
          <div className="flex flex-col items-center justify-center h-full text-center space-y-3 py-12">
            <div className="w-14 h-14 rounded-full bg-accent/10 flex items-center justify-center text-accent">
              <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
            </div>
            <div>
              <h3 className="text-sm font-bold text-foreground">No messages yet</h3>
              <p className="text-xs text-muted-foreground mt-1">
                Be the first to say something! Use @mentions or type @ai to brainstorm.
              </p>
            </div>
          </div>
        )}

        {messages.map((msg, idx) => {
          const prevMsg = idx > 0 ? messages[idx - 1] : null;
          const isOwn = msg.sender_id === currentUserId;
          const showSenderHeader =
            !prevMsg ||
            prevMsg.sender_id !== msg.sender_id ||
            new Date(msg.created_at).getTime() - new Date(prevMsg.created_at).getTime() > 5 * 60 * 1000;

          return (
            <MessageBubble
              key={msg.id}
              message={msg}
              isOwn={isOwn}
              showSenderHeader={showSenderHeader}
              currentUserId={currentUserId}
              members={activeMembers}
              onReply={() => setReplyTo(msg)}
              onEdit={() => setEditingMessage(msg)}
              onDelete={() => handleDelete(msg.id)}
              onReaction={(emoji) => handleReaction(msg.id, emoji)}
            />
          );
        })}

        {/* AI Thinking Bubble */}
        {isAiThinking && (
          <div className="flex items-center gap-2 p-3 bg-accent/10 border border-accent/20 rounded-xl max-w-xs text-xs text-foreground animate-pulse">
            <span className="w-2 h-2 rounded-full bg-accent animate-bounce" />
            <span className="font-medium">AI Assistant is analyzing and typing...</span>
          </div>
        )}

        {/* Active AI Plan Card Proposal */}
        {activeAiPlan && (
          <div className="pt-2 max-w-xl">
            <PlanCard
              plan={activeAiPlan}
              roomId={roomId}
              canEditTasks={canEditTasks}
              onDismiss={() => setActiveAiPlan(null)}
              onConfirmed={() => {}}
            />
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Reply / Edit banner */}
      {(replyTo || editingMessage) && (
        <div className="px-4 py-2 bg-muted/70 border-t border-border flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <span className="text-xs font-semibold text-accent">
              {editingMessage ? "Editing message" : `Replying to ${replyTo?.profiles?.display_name || "message"}`}
            </span>
            <p className="text-xs text-muted-foreground truncate">
              {editingMessage?.content || replyTo?.content}
            </p>
          </div>
          <button
            onClick={() => {
              setReplyTo(null);
              setEditingMessage(null);
            }}
            className="text-muted-foreground hover:text-foreground transition-colors p-1"
            aria-label="Cancel"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}

      {/* Message input */}
      <MessageInput
        roomId={roomId}
        members={activeMembers}
        onSend={editingMessage ? handleEdit : handleSend}
        editingContent={editingMessage?.content}
        placeholder={
          editingMessage
            ? "Edit your message..."
            : replyTo
              ? `Reply to ${replyTo.profiles?.display_name || "message"}...`
              : "Type a message... Use @ to mention teammates"
        }
      />
    </div>
  );
};
