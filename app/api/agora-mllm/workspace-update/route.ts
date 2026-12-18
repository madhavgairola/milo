import { NextRequest, NextResponse } from 'next/server';
import { AgoraClient, Area } from 'agora-agents';

export async function POST(req: NextRequest) {
  try {
    const { agent_id, text, interrupt = false } = await req.json();
    if (!agent_id || !text) {
      return NextResponse.json({ status: 'skipped' });
    }

    const appId = process.env.AGORA_APP_ID;
    const appCertificate = process.env.AGORA_APP_CERTIFICATE;
    const customerId = process.env.AGORA_CUSTOMER_ID;
    const customerSecret = process.env.AGORA_CUSTOMER_SECRET;

    if (!appId || !appCertificate || !customerId || !customerSecret) {
      return NextResponse.json({ status: 'skipped' });
    }

    const client = new AgoraClient({
      area: Area.US,
      appId,
      appCertificate,
      customerId,
      customerSecret,
    });

    await client.agentManagement.agentThink({
      appid: appId,
      agentId: agent_id,
      text: String(text),
      on_listening_action: interrupt ? 'interrupt' : 'inject',
      on_thinking_action: interrupt ? 'interrupt' : 'append',
      on_speaking_action: interrupt ? 'interrupt' : 'append',
    });

    return NextResponse.json({ status: 'synced' });
  } catch (err: any) {
    console.warn('[api/agora-mllm/workspace-update]', err?.message || err);
    return NextResponse.json({ status: 'warn', detail: err?.message });
  }
}
