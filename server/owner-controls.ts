import {pool} from './db.js';
import type {OwnerControls} from '../shared/owner-controls.js';

export async function ownerControls(){
 return (await pool.query<OwnerControls>('SELECT version,web_voice,telegram_voice,meetings FROM owner_controls WHERE id=1')).rows[0];
}
