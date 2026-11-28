"use client";
import {useEffect,useState} from 'react';
import {supabase} from '@/lib/supabase';
import type {CurrentEconomics} from '@/lib/economics';
export function useEconomics(){const [current,setCurrent]=useState<CurrentEconomics|null>(null),[error,setError]=useState('');useEffect(()=>{let active=true;const load=()=>{void supabase().rpc('ryvo_current_economics').then(({data,error})=>{if(!active)return;if(error)setError('Current phase unavailable. Refresh before making a payment.');else{setCurrent(data as CurrentEconomics);setError('')}})};load();const timer=setInterval(()=>{if(document.visibilityState==='visible')load()},30000);return()=>{active=false;clearInterval(timer)}},[]);return {current,error};}
