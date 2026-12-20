import React, { useState } from 'react';
import { useAIAssistant, STARTER_QUESTIONS } from 'contexts/AIAssistantContext';
import AssistantView from './AssistantView';
import { useAuth } from 'contexts/AuthContext';
import { useActiveBranchId } from 'contexts/BranchContext';
import { saveAssistantChat } from 'services/api';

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

// docked: the 400px panel beside any page (AssistantDock): no frame of its own, welcome on the left with the starter questions.
const AssistantChat = ({ docked = false }) => {
  // The open chat is shared with the sidebar's Assistant tab (contexts/AIAssistantContext).
  const { messages, setMessages, chatId, chatSaved } = useAIAssistant();
  const branchId = useActiveBranchId();
  const { profile } = useAuth();
  const firstName = (profile?.full_name || '').split(' ')[0] || 'there';
  const [isTyping, setIsTyping] = useState(false);

  const handleSendMessage = async (content) => {
    const userMessage = { id: `user-${Date.now()}`, role: 'user', content, timestamp: new Date() };
    setMessages(prev => [...prev, userMessage]);
    setIsTyping(true);
    await new Promise(resolve => setTimeout(resolve, 300 + Math.random() * 500)); // canned replies for now
    const assistantMessage = { id: `assistant-${Date.now()}`, role: 'assistant', content: getMockResponse(content), timestamp: new Date() };
    const next = [...messages, userMessage, assistantMessage];
    setMessages(next);
    // Save before the input unlocks, so a quick second message never creates a second chat row.
    const saved = next.filter(m => m.id !== 'welcome').map(m => ({ role: m.role, content: m.content, at: m.timestamp }));
    const { data } = await saveAssistantChat({ chatId, branchId, messages: saved, title: saved.find(m => m.role === 'user')?.content });
    if (data) chatSaved(data.id);
    setIsTyping(false);
  };

  return <AssistantView docked={docked} name={firstName} questions={STARTER_QUESTIONS} messages={messages.filter(m => m.id !== 'welcome')} isTyping={isTyping} onSend={handleSendMessage} />;
};

export default AssistantChat;
