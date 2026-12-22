// Draws a hybrid sprite: an upright sprite with an ellipsoid proxy for its volume (a tree canopy). Each texel finds
// where the view ray meets the proxy's front surface. Surfaces facing the sun less than _AwayBelow (a stylized
// terminator, so a high sun still rounds the canopy) take the away tint; the others
// are traced towards the sun for cast shadows, starting just off that surface. Texels outside the proxy (the trunk)
// are traced from the sprite plane like any upright sprite. Light stays in the same fixed steps as everywhere else.
Shader "World/HybridSprite"
{
    Properties
    {
        [PerRendererData] _MainTex ("Sprite sheet", 2D) = "white" {}
        _ProxyCenter ("Canopy center (x, y, height)", Vector) = (0, 0, 0, 0)
        _ProxyRadii ("Canopy radius (x), half height (y)", Vector) = (1, 1, 0, 0)
        _AwayBelow ("Away tint below this sun facing (0 = only faces turned away)", Range(0, 1)) = 0.35
    }

    SubShader
    {
        Tags { "RenderType" = "TransparentCutout" "RenderPipeline" = "UniversalPipeline" "Queue" = "AlphaTest" }
        Cull Off

        Pass
        {
            Name "PixelHybridSprite"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "World.hlsl"

            TEXTURE2D(_MainTex);
            float4 _ProxyCenter;
            float4 _ProxyRadii;

            CBUFFER_START(UnityPerMaterial)
                float _AwayBelow;
            CBUFFER_END

            struct Attributes
            {
                float4 positionOS : POSITION;
                float2 uv : TEXCOORD0;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
                float3 positionWS : TEXCOORD1;
            };

            Varyings Vertex(Attributes input)
            {
                Varyings output;
                output.positionWS = TransformObjectToWorld(input.positionOS.xyz);
                output.positionCS = TransformWorldToHClip(output.positionWS);
                output.uv = input.uv;
                return output;
            }

            half4 Fragment(Varyings input) : SV_Target
            {
                half4 color = PixelLoad(_MainTex, input.uv);
                clip(color.a - 0.5);

                // Work in (x, y, height). Moving away from the camera, y grows and height falls by the same amount.
                float3 onPlane = float3(input.positionWS.xy, -input.positionWS.z);
                float3 view = float3(0, 1, -1);
                float3 inverseRadii = 1 / float3(_ProxyRadii.x, _ProxyRadii.x, _ProxyRadii.y);
                float3 offset = (onPlane - _ProxyCenter.xyz) * inverseRadii;
                float3 direction = view * inverseRadii;
                float a = dot(direction, direction);
                float b = 2 * dot(offset, direction);
                float c = dot(offset, offset) - 1;
                float discriminant = b * b - 4 * a * c;

                float3 traceFrom = input.positionWS;
                if (discriminant >= 0)
                {
                    float3 surface = onPlane + view * ((-b - sqrt(discriminant)) / (2 * a));
                    float3 normal = (surface - _ProxyCenter.xyz) * inverseRadii * inverseRadii;
                    float3 normalWS = normalize(float3(normal.xy, -normal.z));
                    if (dot(normalWS, _PixelSunDirection.xyz) <= _AwayBelow)
                        return half4(PixelDaylit(color.rgb * _PixelAwayTint.rgb, input.positionWS), 1);
                    // Step off the surface towards the sun that casts shadows, so the canopy does not shadow its own
                    // lit side.
                    traceFrom = float3(surface.xy, -surface.z) - normalize(float3(_PixelShadowMarch.xy, 1)) * 0.25;
                    if (!PixelFacesShadowLight(normalWS))
                        return half4(PixelDaylit(color.rgb, input.positionWS), 1);
                }

                if (PixelInShadowAt(traceFrom))
                    color.rgb *= _PixelShadowTint.rgb;
                return half4(PixelDaylit(color.rgb, input.positionWS), 1);
            }
            ENDHLSL
        }
    }
}
