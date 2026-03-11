import logging
import json
from openai import AsyncOpenAI
import httpx
from backend.config import settings
from backend.schemas import DraftResponse

logger = logging.getLogger(__name__)

# Initialize AsyncOpenAI client dynamically
client = None

def get_openai_client() -> AsyncOpenAI:
    """Get or create AsyncOpenAI client based on settings"""
    global client
    if client is None:
        if not settings.OPENAI_API_KEY:
            logger.warning("OPENAI_API_KEY is not configured. AI parsing may fail.")
        
        client = AsyncOpenAI(
            api_key=settings.OPENAI_API_KEY or "dummy",
            base_url=settings.OPENAI_BASE_URL
        )
        logger.info(f"AsyncOpenAI client initialized with base_url: {settings.OPENAI_BASE_URL}")
    
    return client

async def parse_brain_dump(text: str) -> DraftResponse:
    """
    Sends the user's unstructured text to the AI and extracts structured tasks.
    Returns a DraftResponse object containing extracted tasks and a summary.
    """
    try:
        ai_client = get_openai_client()
        
        system_message = (
            "You are an AI assistant for 'Jotify', a frictionless task orchestrator.\n"
            "Your job is to parse unstructured text or 'brain dumps' from the user and extract actionable tasks.\n"
            "Identify distinct tasks. If a project or tag is mentioned (e.g. @homelab, #urgent), extract them.\n"
            "You MUST output the result in valid JSON format exactly matching this schema:\n"
            "{\n"
            "  \"tasks\": [\n"
            "    {\"content\": \"Task description\", \"project_name\": \"Project if any\", \"tags\": [\"tag1\"]}\n"
            "  ],\n"
            "  \"summary\": \"Brief summary of what was parsed\"\n"
            "}\n"
            "Only output the raw JSON, no markdown formatting."
        )
        
        user_message = f"Parse the following input into tasks:\n\n{text}"
        
        response = await ai_client.chat.completions.create(
            model=settings.OPENAI_MODEL,
            messages=[
                {"role": "system", "content": system_message},
                {"role": "user", "content": user_message}
            ],
            max_tokens=settings.OPENAI_MAX_TOKENS,
            temperature=settings.OPENAI_TEMPERATURE
        )
        
        # Parse the JSON response
        answer = response.choices[0].message.content.strip()
        
        # Sometimes models return ```json ... ``` despite instructions
        if answer.startswith("```json"):
            answer = answer[7:-3].strip()
        elif answer.startswith("```"):
            answer = answer[3:-3].strip()
            
        data = json.loads(answer)
        
        # Validate and convert using Pydantic
        return DraftResponse(**data)
        
    except Exception as e:
        logger.error(f"Error parsing brain dump via AI: {e}")
        # Return a fallback response
        error_msg = str(e).lower()
        if "connection error" in error_msg or "connect" in error_msg:
            return DraftResponse(
                tasks=[],
                summary="(Task parsing skipped: LLM server is currently offline or unreachable)"
            )
        return DraftResponse(
            tasks=[],
            summary=f"Failed to parse text: {str(e)}"
        )

stt_client = None

def get_stt_client() -> AsyncOpenAI:
    """Get or create AsyncOpenAI client for Speaches STT"""
    global stt_client
    if stt_client is None:
        # Speaches is deployed as an internal docker service
        stt_base_url = "http://speaches:8000/v1"
        stt_client = AsyncOpenAI(
            api_key="REDACTED", # Speaches doesn't require a real API key
            base_url=stt_base_url
        )
        logger.info(f"AsyncOpenAI STT client initialized with base_url: {stt_base_url}")
    return stt_client

async def transcribe_audio(file_content: bytes, filename: str) -> str:
    """
    Sends the audio file to the local speaches container for transcription via OpenAI SDK.
    """
    # Using tiny.en which is extremely fast and heavily optimized for English audio
    model_id = "Systran/faster-whisper-tiny.en"
    
    try:
        client = get_stt_client()
        audio_file = (filename, file_content)
        
        try:
            transcription = await client.audio.transcriptions.create(
                model=model_id,
                file=audio_file,
                response_format="text"
            )
        except Exception as api_err:
            if "not installed locally" in str(api_err):
                logger.info(f"Model {model_id} not installed locally. Downloading now...")
                
                # Download the model via Speaches API
                import urllib.request
                
                # POST /v1/models/{model_id}
                # Using urllib.request to prevent httpx from decoding %2F back into /
                encoded_model_id = model_id.replace("/", "%2F")
                download_url = f"http://speaches:8000/v1/models/{encoded_model_id}"
                
                req = urllib.request.Request(download_url, method="POST")
                try:
                    # Synchronous request, but model downloading takes time anyway
                    with urllib.request.urlopen(req, timeout=300.0) as res:
                        if res.status != 200:
                            raise Exception(f"Status {res.status}")
                except Exception as dl_err:
                    raise Exception(f"Failed to download model: {dl_err}")
                
                logger.info("Model download complete. Retrying transcription...")
                
                # Retry transcription
                transcription = await client.audio.transcriptions.create(
                    model=model_id,
                    file=audio_file,
                    response_format="text"
                )
            else:
                raise api_err
        
        return transcription.strip() if isinstance(transcription, str) else transcription.text.strip()
        
    except Exception as e:
        logger.error(f"Error communicating with speaches server: {e}")
        raise
