// A pond of a world: still freshwater over a muddy bed, on the logical pixel grid, in the look of the sea (World/Ocean).
// - Colour by depth: seven palette stops from clear shallows to the deep middle, read from the distance to the shore
//   (_ShoreDistances, one value per world texel in pixels) with a little noise, so band edges are ragged. The shallowest
//   steps are see-through, so the bed under them shows, with a net of sunlight on it.
// - Gentle ripples rise and fall in place and shade the surface by its tilt; nothing travels, as the water does not flow.
// - No surf: at most a faint darker line where the water meets the bank.
// The water profile (WaterProfile.Apply) gives the pixel size, animation rate and which interactions show;
// WaterInteraction's globals give rain, ripples and contact rings. Texels inside a cast shadow take the shadow tint.
Shader "World/Pond"
{
    Properties
    {
        [HideInInspector] _ShoreDistances ("Shore distances", 2D) = "white" {}

        [Header(Water by depth)]
        _Water0 ("Clear shallows (alpha: how much it covers the bed)", Color) = (0.45, 0.75, 0.55, 0.35)
        _Water1 ("Shallows", Color) = (0.25, 0.62, 0.52, 0.55)
        _Water2 ("Green", Color) = (0.14, 0.5, 0.48, 0.72)
        _Water3 ("Teal", Color) = (0.08, 0.4, 0.45, 0.85)
        _Water4 ("Deep teal", Color) = (0.06, 0.32, 0.42, 0.93)
        _Water5 ("Deep", Color) = (0.05, 0.26, 0.38, 0.98)
        _Water6 ("Middle", Color) = (0.04, 0.22, 0.34, 1)
        _DepthBands ("Pixels from the shore where the second to fifth colours begin", Vector) = (2, 4, 7, 10)
        _DeepBands ("Where the deep (x) and middle (y) colours begin", Vector) = (14, 18, 0, 0)

        [Header(Shallows)]
        _CausticColor ("Sunlight on the bed (alpha: strength)", Color) = (0.8, 1, 0.88, 0.35)
        _Caustics ("Caustics: start depth, end depth, cell size, speed", Vector) = (1, 9, 9, 0.5)

        [Header(Surface)]
        _RippleStrength ("How strongly the ripples shade the surface", Range(0, 1)) = 0.6
        _GlintColor ("Glints on the ripples' crests", Color) = (1, 1, 0.92, 1)
        _EdgeColor ("Where the water meets the bank (alpha: strength)", Color) = (0.2, 0.16, 0.1, 0.35)
    }

    SubShader
    {
        Tags { "RenderType" = "Transparent" "RenderPipeline" = "UniversalPipeline" "Queue" = "Transparent" }
        Blend SrcAlpha OneMinusSrcAlpha
        ZWrite Off
        Cull Off

        Pass
        {
            Name "PixelPond"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #pragma target 3.5
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            TEXTURE2D(_ShoreDistances);
            half4 _Water0, _Water1, _Water2, _Water3, _Water4, _Water5, _Water6;
            float4 _DepthBands, _DeepBands, _Caustics;
            half4 _CausticColor, _GlintColor, _EdgeColor;
            float _RippleStrength;
            float _ShoreRange;    // Distances are capped at this many pixels.
            // From the water profile.
            float _PixelsPerUnit, _AnimationFps;
            float4 _Interaction;  // Ripples, rain splashes, contact rings enabled.
            // Set by WaterInteraction for every camera; the arrays match its MaxRipples and MaxContacts.
            float _WaterRain, _WaterContactCount, _WaterInteractionClock;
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

            float ShoreDistance(int2 texel)
            {
                uint width, height;
                _ShoreDistances.GetDimensions(width, height);
                if (texel.x < 0 || texel.y < 0 || texel.x >= (int)width || texel.y >= (int)height) return 0;
                return LOAD_TEXTURE2D(_ShoreDistances, texel).r;
            }

            half4 Water(int index)
            {
                return index <= 0 ? _Water0 : index == 1 ? _Water1 : index == 2 ? _Water2 : index == 3 ? _Water3
                    : index == 4 ? _Water4 : index == 5 ? _Water5 : _Water6;
            }

            half4 WaterAtDepth(float depth)
            {
                float bands[6] = { _DepthBands.x, _DepthBands.y, _DepthBands.z, _DepthBands.w, _DeepBands.x, _DeepBands.y };
                float previous = 0;
                [unroll] for (int i = 0; i < 6; i++)
                {
                    if (depth < bands[i]) return lerp(Water(i), Water(i + 1), smoothstep(previous, bands[i], depth));
                    previous = bands[i];
                }
                return _Water6;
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

            // A net of sunlight on the bed that shimmers in place: its points wander about their cells without drifting.
            float Caustics(float2 p, float seconds, float depth)
            {
                float fade = smoothstep(_Caustics.x, _Caustics.x + 2, depth) * (1 - smoothstep(_Caustics.y * 0.3, _Caustics.y, depth));
                if (fade <= 0) return 0;
                float t = seconds * _Caustics.w;
                float gap = NetGap(p, t, _Caustics.z, 0);
                float light = 1 - smoothstep(0.35, 1.55, gap);
                return light * fade * lerp(0.04, 0.72, smoothstep(0.3, 0.74, Noise(p / 16 + sin(t * 0.3) * 0.5)));
            }

            // Gentle ripples that rise and fall where they are: standing waves in a few directions, so the surface
            // stirs but nothing travels. Shades the surface by its tilt, with small glints on the crests.
            void Ripples(float2 p, float seconds, float depth, inout half3 color)
            {
                float bend = Noise(p / 23) * 6;
                float a = sin(dot(p, float2(0.21, 0.13)) + bend) * cos(seconds * 0.7);
                float b = sin(dot(p, float2(-0.11, 0.27)) + bend * 0.6) * cos(seconds * 1.1 + 1.7);
                float c = sin(dot(p, float2(0.31, -0.19)) + a * 0.8) * cos(seconds * 1.6 + 0.4);
                float slope = 0.45 * a + 0.35 * b + 0.2 * c;
                float strength = smoothstep(2, 10, depth) * _RippleStrength;
                color *= 1 - strength * 0.25 * smoothstep(0.1, 0.8, -slope);
                color = lerp(color, _Water2.rgb, strength * 0.2 * smoothstep(0.15, 0.75, slope));
                color = lerp(color, _GlintColor.rgb, strength * 0.35 * smoothstep(0.88, 1, slope));
            }

            float Ring(float2 offset, float2 radius)
            {
                float d = length(offset / radius);
                return 1 - smoothstep(0.35, 1, abs(d - 1) * min(radius.x, radius.y));
            }

            // Gameplay ripples (WaterInteraction.SpawnRipple), rings around water contacts and rain splashes, in world pixels.
            float Interactions(float2 p, float seconds)
            {
                float ring = 0;
                if (_Interaction.x > 0)
                    for (uint i = 0; i < 16; i++)
                    {
                        float4 ripple = _WaterRipples[i];
                        float age = _WaterInteractionClock - ripple.z;
                        float radius = 1 + floor(age * _AnimationFps);
                        if (ripple.w <= 0 || age < 0 || radius > ripple.w) continue;
                        float2 offset = p - floor(ripple.xy * _PixelsPerUnit) - 0.5;
                        ring = max(ring, Ring(offset, float2(radius, max(1, radius * 0.5))) * (1 - radius / (ripple.w + 1)));
                    }
                if (_Interaction.z > 0)
                    for (uint j = 0; j < uint(_WaterContactCount); j++)
                    {
                        float4 contact = _WaterContacts[j];
                        float2 offset = p - floor(contact.xy * _PixelsPerUnit) - 0.5;
                        ring = max(ring, Ring(offset, contact.zw + 0.5) * 0.6);
                    }
                if (_Interaction.y > 0 && _WaterRain > 0)
                {
                    float2 cell = floor(p / 8), local = p - cell * 8;
                    float clock = seconds * 2 + Hash(cell);
                    float seed = Hash(cell + floor(clock) * 17);
                    float2 center = 2 + float2(seed, Hash(cell + floor(clock) * 31)) * 4;
                    float age = frac(clock);
                    float drop = Ring(local - center, float2(1 + age * 2, 0.75 + age));
                    ring = max(ring, drop * (1 - age) * step(seed, _WaterRain) * 0.55);
                }
                return floor(saturate(ring) * 4 + 0.5) / 4;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                int2 g = int2(floor((input.positionWS.xy - _WorldOrigin.xy) * _PixelsPerUnit));
                float2 p = g + 0.5;
                float seconds = floor(_Time.y * _AnimationFps) / _AnimationFps;
                float distance = ShoreDistance(g);
                float depth = distance + (Noise(p / 3 + 71.3) - 0.5) * 2 * saturate(distance / 4);
                half4 water = WaterAtDepth(depth);
                half3 color = water.rgb;
                half alpha = water.a;

                // Sunlight on the shallow bed.
                if (depth < _Caustics.y)
                {
                    float light = Caustics(p, seconds, depth) * _CausticColor.a;
                    half coverage = alpha + (1 - alpha) * light;
                    if (coverage > 0) color = lerp(color * alpha, _CausticColor.rgb, light) / coverage;
                    alpha = coverage;
                }

                Ripples(p, seconds, depth, color);

                // A faint darker line where the water meets the bank.
                if (distance < 1.5)
                {
                    color = lerp(color, _EdgeColor.rgb, _EdgeColor.a);
                    alpha = max(alpha, _EdgeColor.a);
                }

                float ring = Interactions(floor(input.positionWS.xy * _PixelsPerUnit) + 0.5, seconds);
                color = lerp(color, _GlintColor.rgb, ring * 0.8);
                alpha = max(alpha, ring);
                if (PixelInShadowAt(input.positionWS - float3(0, 0, 1.0 / 16))) color *= _PixelShadowTint.rgb;
                return half4(PixelDaylit(color, input.positionWS), alpha);
            }
            ENDHLSL
        }
    }
}
