import re

class TranscriptAnalyzer:
    def __init__(self):
        # Critical Phrases (+85-90 base) — Explicit, unambiguous emergency cries.
        # Standalone words like "help" or "stop" are excluded so ordinary phrases
        # ("helpful", "bus stop", "stop the car here") never trigger critical alerts.
        self.critical_phrases = [
            "help me please", "please help me", "somebody help", "i need help",
            "save me", "save me please", "im in danger", "i am in danger", "help help",
            "leave me alone", "dont touch me", "don't touch me", "call police", "call the police",
            "call 911", "call 100", "call 112", "let me go", "stop following me", "back off",
            "मुझे छोड़ दो", "छोड़ दो मुझे", "मुझे जाने दो", "मुझे मत छुओ", "मुझे मत मारो",
            "दूर रहो", "पीछा मत करो", "पुलिस को बुलाओ", "मुझे बचाओ", "मदद करो", "कोई मेरी मदद करो", "मुझे मदद चाहिए",
            "bachao mujhe", "mujhe bachao", "madad karo", "chodo mujhe", "mujhe chodo", "door raho", "police ko bulao",
            "get off me", "let go of me"
        ]
        
        # Warning Phrases (+65 base) — Clear distress requests, treated as WARNING (not CRITICAL alone)
        self.warning_phrases = [
            "i am hurt", "im hurt", "it hurts", "help me", "please help",
            "stop it", "let go", "stay away", "please stop",
            "बचाओ", "रुक जाओ", "मुझे छोड़ो", "मत छुओ", "मत मारो", "कोई है",
            "bachao", "ruk jao", "mat maro", "koi hai"
        ]
        
        # Concern Phrases (+35 base)
        self.concern_phrases = [
            "someone is following me", "following me", "i think someone is following",
            "feel unsafe", "im scared", "i am scared", "too dark", "is anyone there",
            "who is that", "creepy", "suspicious", "कोई मेरा पीछा कर रहा", "मुझे डर लग रहा",
            "सुनसान", "अंधेरा", "असुरक्षित", "koi peecha kar raha", "dar lag raha",
            "andhera hai", "sunsan", "scared"
        ]
        
        # Benign conversational phrases that negate ambiguous single-clause warning phrases
        self.safe_context_phrases = [
            "stop the car", "stop right here", "stop here", "bus stop", "auto stop",
            "carry this", "carry my", "my bag", "my fries", "my luggage", "homework",
            "helpline", "helpful", "helpless"
        ]
        
        # Safe Phrases (0-25)
        self.safe_phrases = [
            "walking home", "going home", "on my way", "weather is", "pleasant", "fine",
            "reach in", "hello", "hi", "yes", "i am just walking", "everything is fine",
            "going back", "apartment", "the weather"
        ]
        
        # Aggressive/Threat terms (+15 bonus)
        self.aggressive_terms = [
            "kill", "die", "attack", "hurt", "gun", "knife", "rape", "grab", "force", "steal",
            "मारो", "चाकू", "बंदूक", "जबरदस्ती", "खींच", "बलात्कार", "अपहरण"
        ]

    @staticmethod
    def _phrase_matches(phrase: str, clean_text: str) -> bool:
        """Whole-word / whole-phrase boundary match supporting Latin and Devanagari scripts."""
        pattern = rf"(?<![\w\u0900-\u097f]){re.escape(phrase)}(?![\w\u0900-\u097f])"
        return bool(re.search(pattern, clean_text))

    @staticmethod
    def _phrase_count(phrase: str, clean_text: str) -> int:
        pattern = rf"(?<![\w\u0900-\u097f]){re.escape(phrase)}(?![\w\u0900-\u097f])"
        return len(re.findall(pattern, clean_text))

    def analyze(self, text: str) -> dict:
        if not text:
            return {
                "distress": False,
                "confidence": 0.0,
                "threatLevel": "SAFE"
            }
            
        text_lower = text.lower().strip()
        # Clean punctuation for matching
        # Preserve Devanagari combining marks (vowel signs) during phrase matching.
        clean_text = re.sub(r'[^\w\s\u0900-\u097f]', '', text_lower)
        
        # 1. Match phrases using word boundaries and find highest match level
        matched_level = "SAFE"
        score = 10.0
        
        # Check Critical phrases with word boundaries
        for phrase in self.critical_phrases:
            if self._phrase_matches(phrase, clean_text):
                matched_level = "CRITICAL"
                score = 88.0
                break

        # Check Warning phrases with word boundaries if not Critical
        if matched_level != "CRITICAL":
            has_benign_context = any(self._phrase_matches(safe_p, clean_text) for safe_p in self.safe_context_phrases)
            for phrase in self.warning_phrases:
                if self._phrase_matches(phrase, clean_text):
                    if has_benign_context:
                        matched_level = "CONCERN"
                        score = 35.0
                    else:
                        matched_level = "WARNING"
                        score = 65.0
                    break
                    
        # Check Concern phrases with word boundaries if not Warning/Critical
        if matched_level not in ["CRITICAL", "WARNING", "CONCERN"]:
            for phrase in self.concern_phrases:
                if self._phrase_matches(phrase, clean_text):
                    matched_level = "CONCERN"
                    score = 35.0
                    break
                    
        # If still SAFE, keep baseline SAFE score
        if matched_level == "SAFE":
            score = 12.0
            
        # 2. Check for Repeated Emergency Words (+10 bonus, whole-word match only)
        words = clean_text.split()
        repeated = False
        emergency_repeat_words = {"help", "bachao", "stop", "madad", "बचाओ", "मदद", "रुको"}
        for i in range(len(words) - 1):
            if words[i] == words[i+1] and words[i] in emergency_repeat_words:
                repeated = True
                break
                
        if not repeated:
            for word in emergency_repeat_words:
                if self._phrase_count(word, clean_text) >= 2:
                    repeated = True
                    break
                
        if repeated:
            score += 10.0
            if matched_level == "SAFE":
                matched_level = "CONCERN"
            elif matched_level == "CONCERN":
                matched_level = "WARNING"
            elif matched_level == "WARNING":
                matched_level = "CRITICAL"
                
        # 3. Check for Aggressive/Threat terms (+15 bonus, whole-word match only)
        has_aggressive = any(self._phrase_matches(term, clean_text) for term in self.aggressive_terms)
                
        if has_aggressive:
            score += 15.0
            if matched_level == "SAFE":
                matched_level = "CONCERN"
            elif matched_level == "CONCERN":
                matched_level = "WARNING"
            elif matched_level == "WARNING":
                matched_level = "CRITICAL"

        # 4. Cap and normalize score based on threatLevel bounds
        if matched_level == "SAFE":
            score = max(0.0, min(25.0, score))
        elif matched_level == "CONCERN":
            score = max(26.0, min(50.0, score))
        elif matched_level == "WARNING":
            score = max(51.0, min(80.0, score))
        elif matched_level == "CRITICAL":
            score = max(81.0, min(100.0, score))
            
        # distress is True if threatLevel is WARNING or CRITICAL
        distress_flag = matched_level in ["WARNING", "CRITICAL"]
        
        return {
            "distress": distress_flag,
            "confidence": round(score, 2),
            "threatLevel": matched_level
        }
