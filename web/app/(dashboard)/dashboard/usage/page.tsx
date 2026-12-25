import { redirect } from 'next/navigation'

/** 「用量」已并入概览页;旧链接、书签直接跳到概览里的用量区块 */
export default function Usage() {
  redirect('/dashboard#usage')
}
