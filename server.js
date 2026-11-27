import express from "express";
import OpenAI from "openai";
import rateLimit from "express-rate-limit";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 10000;

app.set("trust proxy", 1);
app.use(express.json({ limit: "12mb" }));
app.use(express.static(path.join(__dirname, "public")));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false
});

app.use("/api", apiLimiter);

function getClient() {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    const error = new Error("Falta configurar OPENAI_API_KEY en las variables de entorno.");
    error.status = 503;
    throw error;
  }
  return new OpenAI({ apiKey: key });
}

function cleanText(value, max = 12000) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function askAI({ instructions, prompt, imageDataUrl }) {
  const client = getClient();
  const content = [{ type: "input_text", text: prompt }];
  if (imageDataUrl) {
    if (!/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(imageDataUrl)) {
      const error = new Error("La imagen debe ser PNG, JPG, WEBP o GIF.");
      error.status = 400;
      throw error;
    }
    content.push({ type: "input_image", image_url: imageDataUrl });
  }

  const response = await client.responses.create({
    model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
    instructions,
    input: [{ role: "user", content }],
    max_output_tokens: 1800
  });

  return response.output_text || "No pude generar una respuesta. Inténtalo de nuevo.";
}

const tutorInstructions = `Eres NEXORA, un profesor virtual amable, claro y paciente.
Enseñas en español, adaptándote a la edad y nivel que indique el estudiante.
Explica paso a paso, usa ejemplos sencillos y evita inventar datos.
Si recibes una imagen, observa el ejercicio o contenido y explica qué se ve.
No des por hecho que el estudiante entiende: define términos y comprueba la comprensión.
Usa títulos y listas breves.`;

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "NEXORA" });
});

app.post("/api/lesson", async (req, res) => {
  try {
    const topic = cleanText(req.body.topic, 2000);
    const level = cleanText(req.body.level, 100);
    const imageDataUrl = cleanText(req.body.imageDataUrl, 10_000_000);
    if (!topic && !imageDataUrl) return res.status(400).json({ error: "Escribe un tema o adjunta una fotografía." });

    const prompt = `Prepara una clase completa y fácil de seguir sobre: ${topic || "el contenido de la fotografía"}.
Nivel educativo: ${level || "no especificado"}.
Estructura la clase en: 1) objetivo, 2) explicación paso a paso, 3) ejemplos resueltos, 4) resumen, 5) tres preguntas rápidas para comprobar comprensión.
Si hay una fotografía, identifica primero el tema o ejercicio y explica la parte que aparece.`;
    const answer = await askAI({ instructions: tutorInstructions, prompt, imageDataUrl });
    res.json({ lesson: answer });
  } catch (error) {
    console.error("Error en lesson:", error);
    res.status(error.status || 500).json({ error: error.message || "No se pudo preparar la clase." });
  }
});

app.post("/api/reexplain", async (req, res) => {
  try {
    const topic = cleanText(req.body.topic, 2000);
    const previous = cleanText(req.body.previousLesson, 10000);
    const doubt = cleanText(req.body.doubt, 2000);
    const prompt = `El estudiante no entendió esta clase: ${topic}.
Clase anterior: ${previous}
Duda concreta: ${doubt || "No indicó una duda concreta."}
Vuelve a explicar desde cero con palabras más sencillas, otro ejemplo cotidiano y pasos cortos. No repitas exactamente la explicación anterior.`;
    const answer = await askAI({ instructions: tutorInstructions, prompt });
    res.json({ lesson: answer });
  } catch (error) {
    console.error("Error en reexplain:", error);
    res.status(error.status || 500).json({ error: error.message || "No se pudo volver a explicar." });
  }
});

app.post("/api/exercises", async (req, res) => {
  try {
    const topic = cleanText(req.body.topic, 2000);
    const level = cleanText(req.body.level, 100);
    const prompt = `Crea exactamente 5 ejercicios de práctica sobre ${topic}, nivel ${level || "general"}.
Numéralos del 1 al 5. Mezcla dificultad gradual. No incluyas las respuestas todavía.
Termina indicando que el estudiante puede enviar sus respuestas para corregirlas.`;
    const answer = await askAI({ instructions: tutorInstructions, prompt });
    res.json({ exercises: answer });
  } catch (error) {
    console.error("Error en exercises:", error);
    res.status(error.status || 500).json({ error: error.message || "No se pudieron crear los ejercicios." });
  }
});

app.post("/api/exam", async (req, res) => {
  try {
    const topic = cleanText(req.body.topic, 2000);
    const instructionsText = cleanText(req.body.examInstructions, 3000);
    const count = Math.min(40, Math.max(10, Number(req.body.count) || 10));
    const prompt = `Prepara un examen sobre ${topic || "el tema estudiado"}.
Cantidad solicitada: ${count} preguntas. Instrucciones del profesor/estudiante: ${instructionsText || "Ninguna adicional"}.
Respeta la cantidad solicitada y las instrucciones. Si las instrucciones especifican una cantidad distinta, esa cantidad tiene prioridad, con un máximo de 40.
Incluye variedad de selección múltiple, verdadero/falso y respuesta breve. No muestres las soluciones junto a las preguntas.
Al final, entrega una plantilla clara para responder.`;
    const answer = await askAI({ instructions: tutorInstructions, prompt });
    res.json({ exam: answer });
  } catch (error) {
    console.error("Error en exam:", error);
    res.status(error.status || 500).json({ error: error.message || "No se pudo preparar el examen." });
  }
});

app.post("/api/grade", async (req, res) => {
  try {
    const topic = cleanText(req.body.topic, 2000);
    const exam = cleanText(req.body.exam, 10000);
    const answers = cleanText(req.body.answers, 10000);
    const gradingScale = cleanText(req.body.gradingScale, 100);
    if (!exam || !answers) return res.status(400).json({ error: "Faltan el examen o las respuestas." });
    const prompt = `Corrige este examen.
Tema: ${topic}
Examen: ${exam}
Respuestas del estudiante: ${answers}
Escala de calificación: ${gradingScale || "0 a 100"}.
Indica cada respuesta correcta/incorrecta, explica los errores con respeto, calcula la nota y explica cómo mejorar. Si falta información para corregir una pregunta, dilo claramente.`;
    const answer = await askAI({ instructions: tutorInstructions, prompt });
    res.json({ grade: answer });
  } catch (error) {
    console.error("Error en grade:", error);
    res.status(error.status || 500).json({ error: error.message || "No se pudo corregir el examen." });
  }
});

app.post("/api/research", async (req, res) => {
  try {
    const topic = cleanText(req.body.topic, 3000);
    if (!topic) return res.status(400).json({ error: "Escribe qué quieres investigar." });
    const prompt = `Ayuda a realizar una investigación educativa sobre: ${topic}.
Organiza el trabajo con título, introducción, desarrollo por apartados, conclusión y una lista de fuentes o referencias recomendadas.
Distingue hechos conocidos de datos que deban verificarse. No inventes enlaces ni citas bibliográficas exactas. Sugiere palabras clave para buscar fuentes confiables.`;
    const answer = await askAI({ instructions: tutorInstructions, prompt });
    res.json({ research: answer });
  } catch (error) {
    console.error("Error en research:", error);
    res.status(error.status || 500).json({ error: error.message || "No se pudo realizar la investigación." });
  }
});

app.get("/{*splat}", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`NEXORA funcionando en el puerto ${PORT}`);
});
