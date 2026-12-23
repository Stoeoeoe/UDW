// The sea of a world: a flat surface drawn over the seabed, on the logical pixel grid, in a Mediterranean look.
// - Colour by depth: seven palette stops from clear turquoise over the sand to sapphire open sea, read from the
//   distance to land (_ShoreDistances, one value per world texel in pixels) bent by noise into sandbanks, hollows and
//   broad patches far out, with ragged edges. The shallowest steps are see-through, so the sand shelf under them shows,
//   with a caustic net of sunlight on it.
// - Short, broken ripple strokes move across the open sea in the swell direction.
// - The shore: waves break in the shallows, run up the beach and soak into the sand at their high-water mark.
// The look is set on the material. The water profile (WaterProfile.Apply) gives the pixel size, animation rate, swell
// direction and which interactions show; WaterInteraction's globals give the sea state, rain, ripples and contact
// foam. Texels inside a cast shadow take the shadow tint. Ground the surface lies below hides it through the depth test.
Shader "World/Ocean"
{
    Properties
    {
        [HideInInspector] _ShoreDistances ("Shore distances", 2D) = "white" {}

        [Header(Water by depth)]
        _Water0 ("Clear shallows (alpha: how much it covers the sand)", Color) = (0.42, 0.93, 0.87, 0.18)
        _Water1 ("Turquoise", Color) = (0.2, 0.84, 0.84, 0.23)
        _Water2 ("Aqua", Color) = (0.08, 0.7, 0.8, 0.32)
        _Water3 ("Teal blue", Color) = (0.04, 0.55, 0.75, 0.46)
        _Water4 ("Aegean blue", Color) = (0.04, 0.41, 0.68, 0.67)
        _Water5 ("Deep blue", Color) = (0.04, 0.3, 0.59, 0.88)
        _Water6 ("Open sea", Color) = (0.04, 0.22, 0.5, 1)
        _SeabedTint ("Seabed depth tint", Color) = (0.52, 0.92, 0.91, 1)
        _DepthBands ("Pixels from land where turquoise, aqua, teal and Aegean blue begin", Vector) = (6, 16, 32, 54)
        _DeepBands ("Where deep blue (x) and open sea (y) begin; pixels the bands wander near the coast (z) and far out (w)", Vector) = (67, 95, 8, 22)
        _ShallowsWidthVariation ("Shallows Width Variation (along the coast)", Range(0, 0.8)) = 0.55

        [Header(Shallows)]
        _CausticColor ("Sunlight on the sand (alpha: strength)", Color) = (0.86, 1, 0.95, 0.7)
        _Caustics ("Caustics: start depth, end depth, cell size, speed", Vector) = (1.5, 68, 13, 0.68)

        [Header(Surface)]
        _GlintColor ("Sun glints on the brightest crests", Color) = (1, 1, 0.92, 1)
        _SurfaceAnimationFps ("Surface Animation FPS (0 uses sea profile)", Range(0, 60)) = 0

        [Header(Shore)]
        _FoamColor ("Foam", Color) = (0.96, 1, 0.98, 1)
        _WetSandColor ("Wet sand (alpha: how much it darkens the sand)", Color) = (0.55, 0.45, 0.32, 0.3)
        _ShoreWash ("Pixels the run-up reaches, seconds per wave, pixels out where waves form, how long foam lingers", Vector) = (5, 6.5, 22, 0.6)
        _ShelteredSurf ("Surf strength on sheltered shores", Range(0, 1)) = 0.4
        _BreakerIntensity ("Breaker intensity (stronger surf, longer lulls)", Range(0, 1)) = 0
        _TideOffset ("Shoreline shift in pixels (positive moves inland)", Range(-8, 3)) = 0

        [Header(Emission)]
        _EmissionStrength ("Emission strength (0 = fully daylit)", Range(0, 1)) = 0
        _EmissionBoost ("Emission HDR boost (for future bloom)", Range(1, 4)) = 1
        _EmissionThreshold ("Emission luminance threshold", Range(0, 1)) = 0.25
        _EmissionSoftness ("Emission luminance softness", Range(0.01, 1)) = 0.25
    }

    SubShader
    {
        Tags { "RenderType" = "Transparent" "RenderPipeline" = "UniversalPipeline" "Queue" = "Transparent" }
        Blend SrcAlpha OneMinusSrcAlpha
        ZWrite Off
        Cull Off

        Pass
        {
            Name "PixelOcean"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #pragma target 3.5
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            TEXTURE2D(_ShoreDistances);
            SAMPLER(sampler_ShoreDistances);
            float4 _ShoreDistances_TexelSize;
            half4 _Water0, _Water1, _Water2, _Water3, _Water4, _Water5, _Water6;
            float4 _DepthBands, _DeepBands, _Caustics, _ShoreWash;
            float _TideOffset, _SurfaceAnimationFps, _ShallowsWidthVariation;
            float _ShelteredSurf, _BreakerIntensity;
            float _EmissionStrength, _EmissionBoost, _EmissionThreshold, _EmissionSoftness;
            half4 _CausticColor, _GlintColor, _FoamColor, _WetSandColor;
            float _ShoreRange;    // Distances are capped at this many pixels: open water.
            // From the water profile.
            float _PixelsPerUnit, _AnimationFps;
            float4 _SwellShape;   // xy: the swell's travel direction.
            float4 _Interaction;  // Ripples, rain splashes, contact foam enabled.
            // Set by WaterInteraction for every camera; the arrays match its MaxRipples and MaxContacts.
            float _WaterSeaState, _WaterRain, _WaterContactCount, _WaterInteractionClock;
            float4 _WaterRipples[16], _WaterContacts[32];

            struct Attributes { float4 positionOS : POSITION; };
            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 positionWS : TEXCOORD0;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                return output;
            }

            float Hash(float2 p)
            {
                uint2 cell = asuint(int2(p));
                uint h = cell.x * 1597334677u ^ cell.y * 3812015801u;
                h = (h ^ (h >> 16)) * 2246822519u;
                return float(h ^ (h >> 13)) * (1.0 / 4294967296.0);
            }

            float Noise(float2 p)
            {
                float2 cell = floor(p), f = frac(p);
                f = f * f * (3 - 2 * f);
                return lerp(lerp(Hash(cell), Hash(cell + float2(1,0)), f.x),
                    lerp(Hash(cell + float2(0,1)), Hash(cell + 1), f.x), f.y);
            }

            float Fbm(float2 p)
            {
                return Noise(p) * 0.57 + Noise(p * 2.03 + 17.1) * 0.29 + Noise(p * 4.11 + 31.7) * 0.14;
            }

            float ShoreDistance(int2 texel)
            {
                uint width, height;
                _ShoreDistances.GetDimensions(width, height);
                if (texel.x < 0 || texel.y < 0 || texel.x >= (int)width || texel.y >= (int)height) return _ShoreRange;
                return LOAD_TEXTURE2D(_ShoreDistances, texel).r;
            }

            // Distance to rock standing in the sea; the texture holds how much nearer than the range it is.
            float RockDistance(int2 texel)
            {
                uint width, height;
                _ShoreDistances.GetDimensions(width, height);
                if (texel.x < 0 || texel.y < 0 || texel.x >= (int)width || texel.y >= (int)height) return _ShoreRange;
                return _ShoreRange - LOAD_TEXTURE2D(_ShoreDistances, texel).g;
            }

            half4 Water(int index)
            {
                return index <= 0 ? _Water0 : index == 1 ? _Water1 : index == 2 ? _Water2 : index == 3 ? _Water3
                    : index == 4 ? _Water4 : index == 5 ? _Water5 : _Water6;
            }

            // Look back along the incoming swell. On an exposed beach the water gets
            // deeper in that direction. Across a narrow inlet it meets the opposite bank.
            float OffshoreExposure(float2 p, float distance, float span)
            {
                float2 uv = (p - _SwellShape.xy * span) * _ShoreDistances_TexelSize.xy;
                if (any(uv < 0) || any(uv > 1)) return 1;
                float offshore = SAMPLE_TEXTURE2D_LOD(_ShoreDistances, sampler_ShoreDistances, uv, 0).r;
                return smoothstep(-0.2, 0.8, (offshore - distance) / span);
            }

            // The tinted shallows follow broad sandbanks and hollows that stay put as the waves pass.
            float ShallowsWidth(float2 p)
            {
                return 1 + _ShallowsWidthVariation * (2 * Noise(p / 100 + 6.1) - 1);
            }

            // How deep the water looks, in pixels: the distance to land, bent into sandbanks and hollows near the coast
            // and into broad lighter and darker patches far out, with a little fine noise so band edges are ragged.
            float SeaDepth(float2 p, float distance, float tintDistance)
            {
                float coast = (Fbm(p / 34) - 0.5) * 2 * _DeepBands.z * saturate(distance / 8);
                float patches = clamp((Fbm(p / 150 + 41.3) - 0.5) * 5, -1, 1);
                float ragged = (Noise(p / 3 + 71.3) - 0.5) * 2 * saturate(distance / 4);
                return tintDistance + coast + ragged + patches * _DeepBands.w * saturate((distance - _DepthBands.w) / 30);
            }

            half4 WaterAtDepth(float depth)
            {
                float bands[6] = { _DepthBands.x, _DepthBands.y, _DepthBands.z, _DepthBands.w, _DeepBands.x, _DeepBands.y };
                float previous = 0;
                [unroll] for (int i = 0; i < 6; i++)
                {
                    if (depth < bands[i])
                        return lerp(Water(i), Water(i + 1), smoothstep(previous, bands[i], depth));
                    previous = bands[i];
                }
                return _Water6;
            }

            float WaveletSample(float2 at, float span)
            {
                float bend = smoothstep(-1, 3, at.x);
                float halfWidth = saturate(span - abs(at.x)) * 0.62;
                return abs(at.y - bend) < halfWidth ? 1 : 0;
            }

            void Surface(float2 p, float seconds, float depth, float windDistance, inout half3 color)
            {
                if (depth > _DepthBands.y)
                {
                    // The crest drifts continuously inside the cell; the output stays on the island's pixel grid.
                    float2 cellSize = float2(29, 17);
                    float2 cell = floor(p / cellSize);
                    float clock = seconds * 0.22 + Hash(cell);
                    float2 seed = cell + floor(clock) * 17;
                    float age = frac(clock);
                    float span = (1 - abs(age * 2 - 1)) * (2 + 3 * Hash(seed + 41));
                    float2 root = float2(7, 5) + float2(Hash(seed + 13) * 13, Hash(seed + 29) * 6)
                        + _SwellShape.xy * (age - 0.5) * 5;
                    float2 offset = p - cell * cellSize - root;
                    if (abs(offset.x) < span + 0.5 && abs(offset.y - 0.5) < 1.5
                        && Hash(seed + 57) < 0.42 + 0.25 * _WaterSeaState)
                    {
                        // Rotated four-sample grid within one logical texel, including the tapered tips.
                        float coverage = 0.25 * (WaveletSample(offset + float2(-0.375, -0.125), span)
                            + WaveletSample(offset + float2(0.125, -0.375), span)
                            + WaveletSample(offset + float2(0.375, 0.125), span)
                            + WaveletSample(offset + float2(-0.125, 0.375), span));
                        color = lerp(color, _Water2.rgb, 0.28 * coverage);
                    }
                }

                // The same front that bends the coastal grass catches the shallow water in short ripples.
                if (windDistance > 2 && windDistance < 40)
                {
                    float gust = CoastalGust(p, _Time.y) * smoothstep(2, 8, windDistance)
                        * (1 - smoothstep(16, 40, windDistance));
                    float patch = Noise(p / float2(11, 7));
                    float rippleSlope = sin(dot(p, float2(0.81, 0.5)) - seconds * 4 + patch * 5);
                    color *= 1 - gust * 0.08 * smoothstep(0.45, 0.95, -rippleSlope);
                    color = lerp(color, _GlintColor.rgb, gust * 0.19 * smoothstep(0.63, 0.96, rippleSlope) * patch);
                }
            }

            // Pixels between the nearest and second-nearest of a field of wandering points: small along the borders of
            // their cells, which make a net.
            float NetGap(float2 p, float seconds, float size, float salt)
            {
                float2 q = p / size;
                float2 cell = floor(q), local = frac(q);
                float nearest = 10, second = 10;
                [unroll] for (int y = -1; y <= 1; y++)
                    [unroll] for (int x = -1; x <= 1; x++)
                    {
                        float2 neighbour = float2(x, y);
                        float2 seed = float2(Hash(cell + neighbour + salt), Hash(cell + neighbour + salt + 57));
                        float2 centre = 0.5 + 0.4 * sin(seed * 6.2831853 + seconds * (0.6 + seed.yx * 0.6));
                        float d = length(neighbour + centre - local);
                        second = d < nearest ? nearest : min(second, d);
                        nearest = min(nearest, d);
                    }
                return (second - nearest) * size;
            }

            // Refract the light net through a moving ripple so its filaments bow between junctions.
            float Caustics(float2 p, float seconds, float depth)
            {
                float fade = smoothstep(_Caustics.x, _Caustics.x + 3, depth) * (1 - smoothstep(_Caustics.y * 0.3, _Caustics.y, depth));
                if (fade <= 0) return 0;
                float t = seconds * _Caustics.w;
                float2 ripple = sin(p.yx / (_Caustics.z * 0.57) + float2(0.63, -0.47) * t);
                float gap = NetGap(p + ripple * (_Caustics.z * 0.24) + float2(1.1, 0.5) * t, t, _Caustics.z, 0);
                // Short sections of each filament catch light in one of two flat tones.
                float focus = smoothstep(0.18, 0.84, Noise(p / 19 + ripple * 0.22 + t * 0.09));
                if (gap > 0.7 || focus < 0.36) return 0;
                return (focus > 0.72 ? 0.59 : 0.28) * fade;
            }

            float WaveRunUp(float2 p, float count, float setPhase, float impact)
            {
                float runUp = 0.63 + 0.22 * sin(setPhase) + 0.15 * Noise(p / 30 + count * 7.3);
                return lerp(runUp, 1, 0.75 * impact);
            }

            // openness runs from 1 on a beach to 0 beside rock, where the run-up dies away.
            void Shore(float2 p, float distance, float openness, float seconds, inout half3 color, inout half alpha)
            {
                float storm = _WaterSeaState;
                float reach = _ShoreWash.x * (0.5 + Noise(p / 40 + 2.9)) * (1 + storm * 0.6);
                float formAt = _ShoreWash.z * (1 + storm * 0.4) * (1 + 0.35 * _BreakerIntensity);
                if (distance > formAt + 3) return;
                float landDistance = distance - _TideOffset;
                float exposure = min(OffshoreExposure(p, landDistance, 9), OffshoreExposure(p, landDistance, 28));
                float strength = lerp(_ShelteredSurf, 1, exposure);
                float impact = _BreakerIntensity * strength;
                reach *= lerp(0.38, 1, strength) * (1 + 0.5 * impact) * openness;
                formAt *= lerp(0.45, 1, strength);
                // Alongshore lag lets the incoming swell peel around the beach.
                float wave = seconds / _ShoreWash.y - dot(p, _SwellShape.xy) / 190 + Noise(p / 64) * 0.24;
                // Keep run-up and soak-in times fixed; extra time goes between waves.
                float spacing = 1 + _BreakerIntensity;
                float count = floor(wave / spacing);
                float cycle = wave - count * spacing;
                float at = distance + (Noise(p / float2(5, 3) + 11.3) - 0.5) * 2;

                // Several swells build and subside together, with smaller differences between neighbours.
                float setPhase = count * 1.43 + Noise(p / 90) * 2;
                float runUp = WaveRunUp(p, count, setPhase, impact);
                // Over the sloping shelf, wave speed falls with the square root of depth.
                // The broken front slows to a stop at its furthest reach.
                const float arrival = 0.4;
                float incoming = saturate(1 - cycle / arrival);
                float uprush = saturate((0.6 - cycle) / (0.6 - arrival));
                float edge = reach * (1 - runUp * (1 - uprush * uprush));
                float crest = edge + (formAt - reach) * incoming * (0.35 + 0.65 * incoming);
                float fromEdge = at - edge;
                if (at < reach)
                {
                    // The footprint stays put as the sheet thins. Keep the last wave's damp
                    // outline across the cycle boundary, even when this wave falls short of it.
                    float covered = smoothstep(-0.5, 0.5, fromEdge) * smoothstep(arrival, arrival + 0.03, cycle);
                    float previousRunUp = WaveRunUp(p, count - 1, setPhase - 1.43, impact);
                    float previous = smoothstep(-0.5, 0.5, at - reach * (1 - previousRunUp));
                    float wet = max(covered * (1 - smoothstep(1, spacing + 0.6, cycle)),
                        previous * (1 - smoothstep(1, spacing + 0.6, cycle + spacing)));
                    float sheet = covered * (1 - smoothstep(0.6, 1, cycle));
                    float water = lerp(sheet, 1, smoothstep(reach - 1, reach, at));
                    float sandAlpha = _WetSandColor.a * wet * (1 - water);
                    float waterAlpha = water * (alpha + (1 - alpha) * 0.12 * sheet);
                    alpha = sandAlpha + waterAlpha;
                    if (alpha > 0) color = (_WetSandColor.rgb * sandAlpha + color * waterAlpha) / alpha;
                }

                // Follow one front through breaking and run-up. Whitewater trails on its seaward side.
                if (cycle >= 1) return;
                float behind = at - crest;
                float spill = smoothstep(0, 1, 1 - (crest - reach) / (lerp(2, 9, strength * runUp) * (1 + impact)));
                float trailWidth = lerp(1, 5 + 4 * impact, spill * runUp);
                if (behind < -1.5 || behind > trailWidth + 1) return;
                float patch = Noise(p / 7 + count * 9.7);
                float rim = 1 - smoothstep(0.25, lerp(0.85, 1.45, spill), abs(behind));
                float foam = rim * lerp(0.14, 0.95, spill) * lerp(0.48, 1, patch);
                if (behind > 0 && spill > 0)
                {
                    float foamTime = min(cycle, 0.6);
                    float lace = NetGap(p - _SwellShape.xy * foamTime * 3 + count * 23.1, count + foamTime, 5, 211);
                    float wake = (1 - smoothstep(0.45, 1.15, lace)) * (1 - smoothstep(0, trailWidth, behind));
                    foam = max(foam, wake * spill * smoothstep(0.16, 0.64, patch));
                }
                foam *= smoothstep(0, 0.07, cycle)
                    * (1 - smoothstep(0, clamp(_ShoreWash.w, 0.01, 1), (cycle - 0.6) / 0.4));
                foam = saturate(foam * strength * lerp(0.58, 1, runUp) * (1 + 0.5 * impact));
                color = lerp(color, _FoamColor.rgb, foam);
                alpha = max(alpha, foam);
            }

            // Rock is a cliff in the sea: the swell washes up in a thin, soft collar there,
            // and each wave sends a faint ring back out.
            void RockSurf(float2 p, float distance, float seconds, inout half3 color, inout half alpha)
            {
                if (distance > 12) return;
                float patch = Noise(p / 9 + float2(seconds * 0.15, 7.7));

                float2 seaward = (p - _SwellShape.xy * 9) * _ShoreDistances_TexelSize.xy;
                float beyond = _ShoreRange - SAMPLE_TEXTURE2D_LOD(_ShoreDistances, sampler_ShoreDistances, seaward, 0).g;
                float exposure = smoothstep(-0.2, 0.8, (beyond - distance) / 9);
                float strength = lerp(_ShelteredSurf, 1, exposure) * (1 + 0.6 * _WaterSeaState);
                float wave = seconds / _ShoreWash.y - dot(p, _SwellShape.xy) / 190 + Noise(p / 40) * 0.6;
                float cycle = frac(wave);
                float swell = 0.5 + 0.5 * cos(cycle * 6.2831853);
                // The wash thins out seaward and along the rock in even steps, and swells with each wave.
                float wash = saturate((patch - 0.3) * 2) * (0.6 + 0.4 * swell * strength) * saturate(1 - (distance - 1) / (1.5 + 2 * patch));
                float foam = 0.5 * floor(wash * 4 + 0.5) / 4;
                float ring = 3 + 8 * cycle;
                float drift = (1 - cycle) * strength * smoothstep(0.5, 0.7, Noise(p / 14 + floor(wave) * 5.3));
                foam = max(foam, 0.2 * drift * step(abs(distance + (patch - 0.5) * 3 - ring), 0.6));
                // Thin foam keeps the sea's tint; plain white over the dark water would turn stone grey.
                color = lerp(color, _FoamColor.rgb * half3(0.55, 0.9, 1), saturate(foam));
                alpha = max(alpha, saturate(foam));
            }

            float Ring(float2 offset, float2 radius)
            {
                float d = length(offset / radius);
                return 1 - smoothstep(0.35, 1, abs(d - 1) * min(radius.x, radius.y));
            }

            // Gameplay ripples (WaterInteraction.SpawnRipple), foam around water contacts and rain splashes, in world pixels.
            float Interactions(float2 p, float seconds)
            {
                float foam = 0;
                if (_Interaction.x > 0)
                    for (uint i = 0; i < 16; i++)
                    {
                        float4 ripple = _WaterRipples[i];
                        float age = _WaterInteractionClock - ripple.z;
                        float radius = 1 + floor(age * _AnimationFps);
                        if (ripple.w <= 0 || age < 0 || radius > ripple.w) continue;
                        float2 offset = p - floor(ripple.xy * _PixelsPerUnit) - 0.5;
                        foam = max(foam, Ring(offset, float2(radius, max(1, radius * 0.5))) * (1 - radius / (ripple.w + 1)));
                    }
                if (_Interaction.z > 0)
                    for (uint j = 0; j < uint(_WaterContactCount); j++)
                    {
                        float4 contact = _WaterContacts[j];
                        float2 offset = p - floor(contact.xy * _PixelsPerUnit) - 0.5;
                        foam = max(foam, Ring(offset, contact.zw + 0.5) * 0.6);
                    }
                if (_Interaction.y > 0 && _WaterRain > 0)
                {
                    float2 cell = floor(p / 8), local = p - cell * 8;
                    float clock = seconds * 2 + Hash(cell);
                    float seed = Hash(cell + floor(clock) * 17);
                    float2 center = 2 + float2(seed, Hash(cell + floor(clock) * 31)) * 4;
                    float age = frac(clock);
                    float drop = Ring(local - center, float2(1 + age * 2, 0.75 + age));
                    foam = max(foam, drop * (1 - age) * step(seed, _WaterRain) * 0.55);
                }
                return floor(saturate(foam) * 4 + 0.5) / 4;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                int2 g = int2(floor((input.positionWS.xy - _WorldOrigin.xy) * _PixelsPerUnit));
                float2 p = g + 0.5;
                float interactionTime = floor(_Time.y * _AnimationFps) / _AnimationFps;
                float surfaceTime = _SurfaceAnimationFps == 0 ? interactionTime
                    : floor(_Time.y * _SurfaceAnimationFps) / _SurfaceAnimationFps;
                float distance = ShoreDistance(g) + _TideOffset;
                float shallows = 1 - smoothstep(_DepthBands.z, _DeepBands.y, distance);
                float tintDistance = distance;
                if (shallows > 0) tintDistance = lerp(distance, distance / ShallowsWidth(p), shallows);
                float depth = SeaDepth(p, distance, tintDistance);
                half4 water = WaterAtDepth(depth);
                half3 color = water.rgb;
                half alpha = water.a;

                // Sunlight on the shallow sand (or molten glow lift when emissive).
                float causticGlow = 0;
                if (depth < _Caustics.y)
                {
                    // Composite the lit filament over the transparent tint. A clear sandbar can
                    // catch bright light even where the surrounding water adds very little color.
                    float light = Caustics(p, surfaceTime, depth) * _CausticColor.a;
                    causticGlow = light * 0.65;
                    half coverage = alpha + (1 - alpha) * light;
                    if (coverage > 0) color = lerp(color * alpha, _CausticColor.rgb, light) / coverage;
                    alpha = coverage;
                }

                Surface(p, surfaceTime, depth, tintDistance, color);

                // Beach waves die away towards rock.
                float toRock = RockDistance(g);
                float openness = smoothstep(4, 20, toRock);
                if (openness > 0) Shore(p, distance, openness, surfaceTime, color, alpha);
                RockSurf(p, toRock, surfaceTime, color, alpha);

                float foam = Interactions(floor(input.positionWS.xy * _PixelsPerUnit) + 0.5, interactionTime);
                color = lerp(color, _FoamColor.rgb, foam);
                alpha = max(alpha, foam);
                half lum = dot(color, half3(0.299, 0.587, 0.114));
                half emission = _EmissionStrength * saturate(smoothstep(_EmissionThreshold, _EmissionThreshold + _EmissionSoftness, lum) + causticGlow);
                // Shadows are tested from beach height: the shadow test reads whole tile levels, and a beach tile the
                // rounded shore leaves water in would otherwise shade that water; taller land still casts shadows on it.
                if (PixelInShadowAt(input.positionWS - float3(0, 0, 1.0 / 16)))
                    color = lerp(color * _PixelShadowTint.rgb, color, emission);
                return half4(PixelDaylitEmissive(color, input.positionWS, emission, _EmissionBoost), alpha);
            }
            ENDHLSL
        }
    }
}
