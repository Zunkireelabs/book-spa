import React, { useState, useRef, useEffect } from 'react';
import { useBodyScrollLock } from '../BottomSheet';
import Icon from '../../AppIcon';
import { useAIAssistant, STARTER_QUESTIONS } from 'contexts/AIAssistantContext';
import ChatMessage from './ChatMessage';
import ChatInput from './ChatInput';
import TypingIndicator from './TypingIndicator';
import Tooltip from 'components/ui/Tooltip';
import { useActiveBranchId } from 'contexts/BranchContext';
import { saveAssistantChat } from 'services/api';
import Button from 'components/ui/Button';

// Mock responses for Zennly domain
const getMockResponse = (message) => {
  const lowerMessage = message.toLowerCase();

  // Greetings
  if (['hello', 'hi', 'hey'].some(g => lowerMessage.includes(g))) {
    return "Hi! I'm your AI assistant. I can help you with:\n\n• Finding and managing bookings\n• Understanding your revenue\n• Checking team availability\n• Answering questions about Zennly\n\nHow can I help you today?";
  }

  // Bookings
  if (['booking', 'appointment', 'reservation'].some(k => lowerMessage.includes(k))) {
    return "Based on your booking data, I can help you:\n\n• View today's appointments\n• Check pending bookings that need confirmation\n• Find bookings by customer name or phone\n• See upcoming schedule\n\nWhat would you like to know about your bookings?";
  }

  // Revenue
  if (['revenue', 'money', 'income', 'earnings', 'paid'].some(k => lowerMessage.includes(k))) {
    return "I can provide insights on your revenue:\n\n• Today's collections from paid bookings\n• Comparison with yesterday and last week\n• Average revenue per booking\n• Top performing services\n\nWould you like me to analyze any specific period?";
  }

  // Therapists / Staff
  if (['therapist', 'staff', 'employee', 'team'].some(k => lowerMessage.includes(k))) {
    return "For team management, I can help with:\n\n• Checking team availability\n• Viewing utilization rates\n• Seeing who's assigned to upcoming bookings\n• Finding available slots for a specific therapist\n\nWhat do you need to know about your team?";
  }

  // Schedule / Calendar
  if (['schedule', 'calendar', 'today', 'tomorrow', 'week'].some(k => lowerMessage.includes(k))) {
    return "I can help you understand your schedule:\n\n• View appointments for any date\n• Check peak hours and busy times\n• See room utilization\n• Find available time slots\n\nWhich date or time period are you interested in?";
  }

  // Help
  if (['help', 'what can you', 'how do'].some(k => lowerMessage.includes(k))) {
    return "I'm here to help you manage Zennly more efficiently! I can assist with:\n\n• **Bookings** - Find, filter, and understand appointment data\n• **Revenue** - Analyze earnings and financial insights\n• **Staff** - Check therapist availability and performance\n• **Schedule** - View calendar and find open slots\n• **Reports** - Summarize daily operations\n\nJust ask me anything in natural language!";
  }

  // Thank you
  if (['thank', 'thanks', 'thx'].some(k => lowerMessage.includes(k))) {
    return "You're welcome! Feel free to ask if you need anything else. I'm always here to help you manage your business efficiently.";
  }

  // Default
  return "I understand you're asking about your business operations. I can help with bookings, revenue, team schedules, and more.\n\nCould you be more specific about what you'd like to know? For example:\n• \"Show me today's bookings\"\n• \"How is revenue this week?\"\n• \"Which therapists are available?\"";
};

const AIAssistantPanel = () => {
  // The open chat is shared with the sidebar's Assistant tab (contexts/AIAssistantContext).
  const { isOpen, closeAssistant, messages, setMessages, chatId, chatSaved, suggesting } = useAIAssistant();
  const branchId = useActiveBranchId();
  const [isTyping, setIsTyping] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const messagesEndRef = useRef(null);

  useBodyScrollLock(isOpen);
  const panelWidth = isExpanded ? 600 : 400;
  const title = messages.find(m => m.role === 'user')?.content || 'New chat';

  // Scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  const handleSendMessage = async (content) => {
    // Add user message
    const userMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content,
      timestamp: new Date(),
    };
    setMessages(prev => [...prev, userMessage]);
    setIsTyping(true);

    // Simulate API delay (300-800ms)
    await new Promise(resolve => setTimeout(resolve, 300 + Math.random() * 500));

    // Get mock response
    const responseContent = getMockResponse(content);

    const assistantMessage = {
      id: `assistant-${Date.now()}`,
      role: 'assistant',
      content: responseContent,
      timestamp: new Date(),
    };

    const next = [...messages, userMessage, assistantMessage];
    setMessages(next);
    // Save before the input unlocks, so a quick second message never creates a second chat row.
    const saved = next.filter(m => m.id !== 'welcome').map(m => ({ role: m.role, content: m.content, at: m.timestamp }));
    const { data } = await saveAssistantChat({
      chatId, branchId, messages: saved, title: saved.find(m => m.role === 'user')?.content,
    });
    if (data) chatSaved(data.id);
    setIsTyping(false);
  };

  // Mockups 1B / 3E: beside the page on desktop; full screen on phone, where ✕ goes back.
  return (
    <div
      className={`h-full transition-all duration-500 ease-out overflow-hidden max-lg:fixed max-lg:inset-0 max-lg:z-modal max-lg:w-full! ${
        isOpen ? 'opacity-100' : 'w-0 opacity-0 max-lg:pointer-events-none'
      }`}
      style={{ width: isOpen ? panelWidth : 0 }}
      inert={isOpen ? undefined : true}
    >
      <div
        className={`h-full max-lg:w-full! bg-white rounded-xl max-lg:rounded-none border border-border flex flex-col overflow-hidden transition-transform duration-500 ease-out ${
          isOpen ? 'translate-x-0' : 'translate-x-8'
        }`}
        style={{ width: panelWidth }}
      >
        {/* Header: the chat's title */}
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border pl-4 pr-2.5">
          <b className="min-w-0 flex-1 truncate text-sm font-semibold text-text-primary">{title}</b>
          <div className="flex items-center gap-0.5 text-text-tertiary">
            <Tooltip label={isExpanded ? 'Collapse' : 'Expand'} className="contents"><Button variant="ghost" size="sm" iconOnly iconName={isExpanded ? 'Minimize2' : 'Maximize2'} aria-label={isExpanded ? 'Collapse' : 'Expand'} onClick={() => setIsExpanded(!isExpanded)} className="max-lg:hidden" /></Tooltip>
            <Button variant="ghost" size="sm" iconOnly iconName="X" aria-label="Close" onClick={closeAssistant} />
          </div>
        </div>

        {/* Messages */}
        <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto overscroll-contain px-4 py-5 text-sm leading-normal">
          {messages.map(message => (
            <ChatMessage key={message.id} message={message} />
          ))}
          {/* Suggestions (the sidebar's Suggestions row): starter questions as chips until the first one is asked */}
          {suggesting && messages.length === 1 && !isTyping && (
            <div className="flex flex-wrap gap-1.5">
              {STARTER_QUESTIONS.map(q => (
                <Button key={q} variant="secondary" size="xs" onClick={() => handleSendMessage(q)}>
                  {q}
                </Button>
              ))}
            </div>
          )}
          {isTyping && <TypingIndicator />}
          <div ref={messagesEndRef} />
        </div>

        <ChatInput onSend={handleSendMessage} disabled={isTyping} />
      </div>
    </div>
  );
};

export default AIAssistantPanel;
