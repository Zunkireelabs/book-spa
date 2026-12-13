import React, { createContext, useContext, useState, useCallback } from 'react';

const AIAssistantContext = createContext(null);

export const WELCOME_MESSAGE = {
  id: 'welcome',
  role: 'assistant',
  content: "Hi! I'm your AI assistant. I can help you with:\n\n• Finding and managing bookings\n• Understanding your revenue\n• Answering questions about your business\n\nHow can I help you today?",
  timestamp: new Date(),
};

// The sidebar's Suggestions row (mockup 1B): ready questions shown as chips in a new chat. Its count is this list's length.
export const STARTER_QUESTIONS = ['Who is free at 4pm today?', 'Unpaid bookings this week', "Today's sales so far"];

// The open chat lives here, not in the panel, so the sidebar's Assistant tab (ZNLY-580) can open one beside any page.
export const AIAssistantProvider = ({ children }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState([WELCOME_MESSAGE]);
  const [chatId, setChatId] = useState(null);
  const [savedAt, setSavedAt] = useState(0); // bumped after a save, so the past-chats list re-reads
  const [suggesting, setSuggesting] = useState(false); // the open new chat shows the starter questions

  const openAssistant = useCallback(() => setIsOpen(true), []);
  const closeAssistant = useCallback(() => setIsOpen(false), []);
  const toggleAssistant = useCallback(() => setIsOpen(prev => !prev), []);

  const newChat = useCallback((withSuggestions = false) => {
    setMessages([WELCOME_MESSAGE]);
    setChatId(null);
    setSuggesting(withSuggestions === true);
    setIsOpen(true);
  }, []);
  const suggest = useCallback(() => newChat(true), [newChat]);

  const openChat = useCallback(async (id) => {
    const { getAssistantChat } = await import('services/api'); // contexts do not load api.js up front (ZNLY-508)
    const { data } = await getAssistantChat(id);
    if (!data) return;
    setMessages([WELCOME_MESSAGE, ...data.messages.map((m, i) => ({ id: `saved-${i}`, role: m.role, content: m.content, timestamp: new Date(m.at) }))]);
    setChatId(data.id);
    setSuggesting(false);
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
        suggest,
        suggesting,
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
