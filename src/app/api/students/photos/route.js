import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { auth } from '../../../../auth';
import dbConnect from '../../../../lib/mongodb';
import Student from '../../../../models/Student';
import Dojo from '../../../../models/Dojo';

export const dynamic = 'force-dynamic';

/**
 * Carga diferida de fotos únicamente para los `studentIds` que no estén cacheados
 * (o cuya fecha `updatedAt` cambió) en Dexie IndexedDB del navegador.
 */
export async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user || !['admin', 'editor', 'sensei'].includes(session.user.role)) {
      return NextResponse.json({ success: false, error: 'No autorizado.' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const dojoId = String(body?.dojoId || '').trim();
    const rawIds = Array.isArray(body?.studentIds) ? body.studentIds : [];

    if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) {
      return NextResponse.json({ success: false, error: 'dojoId inválido.' }, { status: 400 });
    }

    await dbConnect();

    // Regla estricta de seguridad para Sensei: solo fotos de su propio dojo
    if (session.user.role === 'sensei') {
      let authorizedDojoId = session.user.dojoId && mongoose.Types.ObjectId.isValid(session.user.dojoId)
        ? String(session.user.dojoId)
        : null;
      if (!authorizedDojoId && session.user.email) {
        const dojo = await Dojo.findOne({
          email: { $regex: new RegExp(`^${session.user.email.trim()}$`, 'i') }
        }).select('_id').lean();
        if (dojo) authorizedDojoId = dojo._id.toString();
      }
      if (!authorizedDojoId || authorizedDojoId !== dojoId) {
        return NextResponse.json({ success: false, error: 'Acceso denegado a este dojo.' }, { status: 403 });
      }
    }

    const validObjIds = rawIds
      .map(id => String(id).trim())
      .filter(id => mongoose.Types.ObjectId.isValid(id))
      .slice(0, 120)
      .map(id => new mongoose.Types.ObjectId(id));

    if (validObjIds.length === 0) {
      return NextResponse.json({ success: true, photos: {} });
    }

    const docs = await Student.find({
      dojoId: new mongoose.Types.ObjectId(dojoId),
      _id: { $in: validObjIds },
      photo: { $exists: true, $ne: '' }
    })
      .select('_id photo updatedAt')
      .lean();

    const photos = {};
    docs.forEach(d => {
      if (d.photo) {
        photos[d._id.toString()] = {
          photo: d.photo,
          updatedAt: d.updatedAt ? new Date(d.updatedAt).toISOString() : ''
        };
      }
    });

    return NextResponse.json(
      { success: true, photos },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('Error en POST /api/students/photos:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Error al cargar fotos de estudiantes.' },
      { status: 500 }
    );
  }
}
