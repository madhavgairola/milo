import { NextRequest, NextResponse } from 'next/server';
import { AgoraClient, Area } from 'agora-agents';

export async function POST(req: NextRequest) {
  try {
    const { agent_id } = await req.json();
    if (!agent_id) {
      return NextResponse.json({ status: 'no_agent' });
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

    await client.agents.stop({
      appid: appId,
      agentId: agent_id,
    });

    return NextResponse.json({ status: 'stopped', agent_id });
  } catch (err: any) {
    console.warn('[api/agora-mllm/stop]', err?.message || err);
    return NextResponse.json({ status: 'warn', detail: err?.message });
  }
}
