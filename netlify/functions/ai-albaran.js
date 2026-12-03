// GastroCost PRO — Netlify Serverless Proxy para Escáner Pro de Albaranes
// Verifica JWT + Plan Pro + Cupo mensual en Supabase UE antes de llamar a Gemini.

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8'
};

function respond(statusCode, payload) {
  return { statusCode, headers: CORS_HEADERS, body: JSON.stringify(payload) };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return respond(405, { ok: false, error: 'Método no permitido' });
  }

  const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || '';
  const geminiKey = process.env.GEMINI_API_KEY || '';

  if (!supabaseUrl || !supabaseAnonKey || !geminiKey) {
    return respond(503, {
      ok: false,
      error: 'Escáner Pro pendiente de configurar variables SUPABASE_URL, SUPABASE_ANON_KEY y GEMINI_API_KEY en Netlify.'
    });
  }

  const authHeader = event.headers.authorization || event.headers.Authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return respond(401, { ok: false, error: 'Se requiere sesión iniciada para usar el Escáner Pro.' });
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return respond(400, { ok: false, error: 'Cuerpo JSON inválido.' });
  }

  const dataUrl = typeof body.base64DataUrl === 'string' ? body.base64DataUrl : '';
  const match = dataUrl.match(/^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/s);
  if (!match) {
    return respond(400, { ok: false, error: 'Adjunto base64 inválido para OCR.' });
  }

  let mimeType = (match[1] || '').trim().toLowerCase();
  if (!mimeType || mimeType === 'application/octet-stream') {
    mimeType = body.mimeType || 'image/jpeg';
  }
  const b64Data = match[2].replace(/\s+/g, '');
  if (b64Data.length > 14 * 1024 * 1024) {
    return respond(413, { ok: false, error: 'Archivo demasiado grande para el escáner Pro (máx. 10 MB).' });
  }

  // 1. Verificación atómica de licencia activa + Plan Pro + cupo mensual en Supabase UE
  let quota;
  try {
    const qRes = await fetch(`${supabaseUrl}/rest/v1/rpc/check_and_increment_ai_quota`, {
      method: 'POST',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: authHeader,
        'Content-Type': 'application/json'
      },
      body: '{}'
    });
    quota = await qRes.json().catch(() => null);
    if (!qRes.ok || !quota || quota.ok !== true) {
      const code = (quota && quota.code) || qRes.status || 403;
      return respond(code, { ok: false, error: (quota && quota.reason) || 'Acceso Pro denegado.', quota });
    }
  } catch (err) {
    return respond(502, { ok: false, error: 'No se pudo verificar la licencia Pro con Supabase: ' + err.message });
  }

  // 2. Llamada a Gemini con la clave privada del servidor
  const systemPrompt = 'Eres un experto auditor de compras y APPCC en hostelería en España. Extrae del albarán o factura los datos en JSON estricto SIN markdown ni texto adicional: {"supplier":"","supplierCif":"","number":"","date":"YYYY-MM-DD","lines":[{"name":"","qty":1,"unit":"kg","unitPrice":0,"supplierLot":"","expiryDate":""}]}. Usa números con punto decimal y precio unitario neto en EUR por kg, L o ud.';
  const userPrompt = 'Extrae proveedor, CIF, número de albarán, fecha y todas las líneas con cantidad, unidad, precio unitario, lote de proveedor y caducidad si aparecen.';

  const geminiBody = JSON.stringify({
    contents: [{
      parts: [
        { text: userPrompt },
        { inlineData: { mimeType, data: b64Data } }
      ]
    }],
    systemInstruction: { parts: [{ text: systemPrompt }] },
    generationConfig: { temperature: 0.1 }
  });

  const models = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'];
  let lastErr = 'Error desconocido de Gemini';
  for (const model of models) {
    try {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 24000);
      const gRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: geminiBody, signal: ac.signal }
      );
      clearTimeout(t);
      if (gRes.ok) {
        const gData = await gRes.json();
        const text = gData.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const cleaned = text.replace(/```json\s*/gi, '').replace(/```/g, '').trim();
        const objM = cleaned.match(/\{[\s\S]*\}/);
        const arrM = !objM ? cleaned.match(/\[[\s\S]*\]/) : null;
        const jsonStr = (objM ? objM[0] : (arrM ? `{"lines":${arrM[0]}}` : cleaned)).replace(/,\s*([}\]])/g, '$1');
        const parsed = JSON.parse(jsonStr);
        return respond(200, { ok: true, model, parsed, quota });
      }
      const errJson = await gRes.json().catch(() => ({}));
      lastErr = errJson.error?.message || `HTTP ${gRes.status}`;
      if (![404, 429, 503].includes(gRes.status)) break;
    } catch (e) {
      lastErr = e.name === 'AbortError' ? 'Tiempo agotado (24s)' : e.message;
    }
  }

  return respond(502, { ok: false, error: 'Escáner Pro no pudo leer el documento: ' + lastErr, quota });
};
