import React, { createContext, useContext, useState, useCallback } from 'react';

const AIAssistantContext = createContext(null);

export const WELCOME_MESSAGE = {
  id: 'welcome',
  role: 'assistant',
  content: "Hi! I'm your AI assistant. I can help you with:\n\n• Finding and managing bookings\n• Understanding your revenue\n• Answering questions about your business\n\nHow can I help you today?",
  timestamp: new Date(),
};

// The open chat lives here, not in the panel, so the sidebar's Assistant tab (ZNLY-580) can open one beside any page.
export const AIAssistantProvider = ({ children }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState([WELCOME_MESSAGE]);
  const [chatId, setChatId] = useState(null);
  const [savedAt, setSavedAt] = useState(0); // bumped after a save, so the past-chats list re-reads

  const openAssistant = useCallback(() => setIsOpen(true), []);
  const closeAssistant = useCallback(() => setIsOpen(false), []);
  const toggleAssistant = useCallback(() => setIsOpen(prev => !prev), []);

  const newChat = useCallback(() => {
    setMessages([WELCOME_MESSAGE]);
    setChatId(null);
    setIsOpen(true);
  }, []);

  const openChat = useCallback(async (id) => {
    const { getAssistantChat } = await import('services/api'); // contexts do not load api.js up front (ZNLY-508)
    const { data } = await getAssistantChat(id);
    if (!data) return;
    setMessages([WELCOME_MESSAGE, ...data.messages.map((m, i) => ({ id: `saved-${i}`, role: m.role, content: m.content, timestamp: new Date(m.at) }))]);
    setChatId(data.id);
    setIsOpen(true);
  }, []);

  const chatSaved = useCallback((id) => { setChatId(id); setSavedAt(Date.now()); }, []);

  return (
    <AIAssistantContext.Provider
      value={{
        isOpen,
        openAssistant,
        closeAssistant,
        toggleAssistant,
        messages,
        setMessages,
        chatId,
        savedAt,
        newChat,
        openChat,
        chatSaved,
      }}
    >
      {children}
    </AIAssistantContext.Provider>
  );
};

export const useAIAssistant = () => {
  const context = useContext(AIAssistantContext);
  if (!context) {
    throw new Error('useAIAssistant must be used within an AIAssistantProvider');
  }
  return context;
};

export default AIAssistantContext;
