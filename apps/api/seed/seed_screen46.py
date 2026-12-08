"""Non-destructive demo course seed."""
import datetime

from core.security import PLATFORM_TENANT
from models.schema import Course, Lesson

COURSE_ID = "crs_seed_genai_01"
LESSONS = [
    ("lsn_seed_genai_01", "What a language model does", "மொழி மாதிரி என்ன செய்கிறது",
     "A language model predicts the next token from the text before it. Prompts steer that prediction.",
     "மொழி மாதிரி முந்தைய உரையிலிருந்து அடுத்த சொல்லைக் கணிக்கிறது. அறிவுறுத்தல்கள் அந்தக் கணிப்பை வழிநடத்துகின்றன.", 15),
    ("lsn_seed_genai_02", "Retrieval-augmented generation", "மீட்டெடுப்புடன் கூடிய உருவாக்கம் (RAG)",
     "RAG fetches relevant passages first, then asks the model to answer from them. This keeps answers grounded.",
     "RAG முதலில் தொடர்புடைய பகுதிகளைத் தேடி எடுக்கிறது, பின்னர் அவற்றிலிருந்து பதிலளிக்க மாதிரியைக் கேட்கிறது.", 20),
    ("lsn_seed_genai_03", "Evaluating answers", "பதில்களை மதிப்பிடுதல்",
     "Check answers against a small test set: correctness, citations and refusals when the source is silent.",
     "ஒரு சிறிய சோதனைத் தொகுப்புடன் பதில்களைச் சரிபார்க்கவும்: சரியான தன்மை, மேற்கோள்கள், மூலத்தில் இல்லாதபோது மறுப்பு.", 20),
]



def seed_screen46(db, college_id: str = "col_demo_001") -> None:
    if db.get(Course, COURSE_ID) is not None:
        return
    course = Course(id=COURSE_ID, college_id=PLATFORM_TENANT,
                    title_en="Generative AI foundations", title_ta="உருவாக்க AI அடிப்படைகள்",
                    track="All", semester=5, skill_key="future_skills", status="published",
                    published_at=datetime.datetime.utcnow().replace(microsecond=0) - datetime.timedelta(days=7))
    db.add(course)
    db.flush()
    for i, (lid, ten, tta, ben, bta, mins) in enumerate(LESSONS, start=1):
        db.add(Lesson(id=lid, college_id=PLATFORM_TENANT, course_id=COURSE_ID,
                      position=i, title_en=ten, title_ta=tta, body_en=ben, body_ta=bta, duration_min=mins))
    db.flush()
